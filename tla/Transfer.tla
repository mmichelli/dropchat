------------------------------ MODULE Transfer ------------------------------
(***************************************************************************)
(* File transfer in Dropchat (`src/app.js`, "files"), between a sender S  *)
(* with one file of N pieces and a receiver R.                            *)
(*                                                                         *)
(* The connection is as Trystero 0.27 gives it (read from its source):    *)
(*                                                                         *)
(*  - One ordered channel each way: `sr` (S to R) and `rs` (R to S).  A   *)
(*    message sent to a connection that is already dead is lost, and the  *)
(*    sender of it is not told.                                           *)
(*  - A piece of 2 MB goes in chunks.  A small message that S sends while *)
(*    a piece is still going out can arrive before that piece.  S sends   *)
(*    "that was all" (`fin` with 1) only after the last piece went out,   *)
(*    so it never passes a piece on the channel.                          *)
(*  - R lets each piece in through a gate (`onReceive`), which waits for  *)
(*    the disk to take the piece before.  A small last piece waits there  *)
(*    as `held`, and messages behind it, also `fin`, are handled first.   *)
(*  - Each side finds out by itself that the other is gone (`SLeave`,     *)
(*    `RLeave`), any time after the connection died.  A side sees a peer  *)
(*    join again only after it saw it leave, and the peer keeps its id.   *)
(*                                                                         *)
(* Every message is [k, t, i]: its kind, its transfer, and a piece number *)
(* or a yes/no.                                                            *)
(*                                                                         *)
(*   S to R   offer, unoffer     the file exists; S took it back           *)
(*            piece (t, i)       piece i of transfer t                     *)
(*            fin (t, 1 or 0)    that was all; or S gave transfer t up     *)
(*   R to S   want (t)           "Download": start transfer t              *)
(*            stop (t)           "Cancel", or R could not go on            *)
(*                                                                         *)
(* `Bug` takes one rule out: "mix" (R ignores the transfer id), "silent"  *)
(* (S does not answer a `want` for a file it took back), "keep" (a        *)
(* transfer runs on after S took the file back) or "race" (R counts the   *)
(* pieces the moment `fin` arrives, also with a piece still at the gate). *)
(***************************************************************************)
EXTENDS Naturals, Sequences

CONSTANTS N, MaxTries, MaxDrops, Bug

VARIABLES
    link,    \* the connection is alive
    sSees,   \* S: R is in the room (`peers`)
    rSees,   \* R: S is in the room
    sr, rs,
    has,     \* S: the file is offered (`myFiles`)
    sendT,   \* S: the transfer it sends, or 0 (`sends`)
    sendI,   \* S: pieces of it sent
    card,    \* R: the file card: "none", "live" or "away"
    recvT,   \* R: the transfer it receives, or 0 (`recvs`)
    got,     \* R: the piece numbers written so far, in order
    held,    \* R: the piece that waits at the gate, or None
    fin,     \* R: "that was all" came for `recvT`, and a piece was still at the gate
    tries, drops,
    saves,   \* history: what R saved, each a sequence of piece numbers
    odd,     \* history: R stopped with "Something odd came through" or "Only part of it arrived"
    late     \* history: S completed a transfer after it took the file back

vars == <<link, sSees, rSees, sr, rs, has, sendT, sendI, card, recvT, got, held, fin,
          tries, drops, saves, odd, late>>

M(k, t, i) == [k |-> k, t |-> t, i |-> i]
None == M("none", 0, 0)
Has(q, k, t) == \E j \in 1..Len(q) : q[j].k = k /\ q[j].t = t
Without(q, j) == SubSeq(q, 1, j - 1) \o SubSeq(q, j + 1, Len(q))
Whole == [j \in 1..N |-> j]

\* What a side sends reaches the channel only if it thinks the peer is there and the connection is alive.
SOut(msgs) == IF sSees /\ link THEN sr \o msgs ELSE sr
ROut(msgs) == IF rSees /\ link THEN rs \o msgs ELSE rs

Init ==
    /\ link = TRUE /\ sSees = TRUE /\ rSees = TRUE
    /\ sr = <<M("offer", 0, 0)>> /\ rs = <<>>
    /\ has = TRUE /\ sendT = 0 /\ sendI = 0
    /\ card = "none" /\ recvT = 0 /\ got = <<>> /\ held = None /\ fin = FALSE
    /\ tries = 0 /\ drops = 0 /\ saves = {} /\ odd = FALSE /\ late = FALSE

----------------------------------------------------------------------------
(* The sender *)

\* "Remove".  A transfer of the file stops, and R is told why, unless Bug = "keep".
SRemove ==
    /\ has
    /\ has' = FALSE
    /\ LET stops == sendT # 0 /\ Bug # "keep"
       IN  /\ sendT' = IF stops THEN 0 ELSE sendT
           /\ sr' = SOut(<<M("unoffer", 0, 0)>> \o (IF stops THEN <<M("fin", sendT, 0)>> ELSE <<>>))
    /\ UNCHANGED <<link, sSees, rSees, rs, sendI, card, recvT, got, held, fin, tries, drops, saves, odd, late>>

SPiece ==
    /\ sendT # 0 /\ sendI < N
    /\ sendI' = sendI + 1
    /\ sr' = SOut(<<M("piece", sendT, sendI + 1)>>)
    /\ UNCHANGED <<link, sSees, rSees, rs, has, sendT, card, recvT, got, held, fin, tries, drops, saves, odd, late>>

SFin ==
    /\ sendT # 0 /\ sendI = N
    /\ sr' = SOut(<<M("fin", sendT, 1)>>)
    /\ sendT' = 0
    /\ late' = (late \/ ~has)
    /\ UNCHANGED <<link, sSees, rSees, rs, has, sendI, card, recvT, got, held, fin, tries, drops, saves, odd>>

\* The file can no longer be read on S's computer.
SFail ==
    /\ sendT # 0
    /\ sr' = SOut(<<M("fin", sendT, 0)>>)
    /\ sendT' = 0
    /\ UNCHANGED <<link, sSees, rSees, rs, has, sendI, card, recvT, got, held, fin, tries, drops, saves, odd, late>>

SRecv ==
    /\ rs # <<>>
    /\ LET m == Head(rs)
           starts == m.k = "want" /\ has
       IN  /\ rs' = Tail(rs)
           /\ sendT' = IF starts THEN m.t ELSE IF m.k = "stop" /\ m.t = sendT THEN 0 ELSE sendT
           /\ sendI' = IF starts THEN 0 ELSE sendI
           /\ sr' = IF m.k = "want" /\ ~has /\ Bug # "silent" THEN SOut(<<M("fin", m.t, 0)>>) ELSE sr
    /\ UNCHANGED <<link, sSees, rSees, has, card, recvT, got, held, fin, tries, drops, saves, odd, late>>

\* S sees R leave: what it was sending ends ("left before it finished").
SLeave ==
    /\ sSees /\ ~link
    /\ sSees' = FALSE
    /\ sendT' = 0
    /\ UNCHANGED <<link, rSees, sr, rs, has, sendI, card, recvT, got, held, fin, tries, drops, saves, odd, late>>

----------------------------------------------------------------------------
(* The receiver *)

\* "Download", "Try again" or "Download again": a new transfer with a new id.
RDownload ==
    /\ rSees /\ card = "live" /\ recvT = 0 /\ tries < MaxTries
    /\ tries' = tries + 1
    /\ recvT' = tries + 1
    /\ got' = <<>>
    /\ fin' = FALSE
    /\ rs' = ROut(<<M("want", tries + 1, 0)>>)
    /\ UNCHANGED <<link, sSees, rSees, sr, has, sendT, sendI, card, held, drops, saves, odd, late>>

\* "Cancel", or the file could not be written: R stops and tells S to stop.
RCancel ==
    /\ recvT # 0
    /\ rs' = ROut(<<M("stop", recvT, 0)>>)
    /\ recvT' = 0
    /\ UNCHANGED <<link, sSees, rSees, sr, has, sendT, sendI, card, got, held, fin, tries, drops, saves, odd, late>>

\* A piece comes off the channel and waits at the gate.
RTake ==
    /\ sr # <<>> /\ Head(sr).k = "piece" /\ held = None
    /\ held' = Head(sr)
    /\ sr' = Tail(sr)
    /\ UNCHANGED <<link, sSees, rSees, rs, has, sendT, sendI, card, recvT, got, fin, tries, drops, saves, odd, late>>

\* The gate opens: the piece is written, and counted.
RGate ==
    /\ held # None
    /\ held' = None
    /\ LET mine == recvT # 0 /\ (held.t = recvT \/ Bug = "mix")
           more == Append(got, held.i)
           over == mine /\ Len(more) > N
           saved == mine /\ fin /\ Len(more) = N
           short == mine /\ fin /\ Len(more) < N
       IN  /\ got' = IF mine THEN more ELSE got
           /\ recvT' = IF over \/ saved \/ short THEN 0 ELSE recvT
           /\ saves' = IF saved THEN saves \cup {more} ELSE saves
           /\ odd' = (odd \/ over \/ short)
           /\ rs' = IF over \/ short THEN ROut(<<M("stop", recvT, 0)>>) ELSE rs
    /\ UNCHANGED <<link, sSees, rSees, sr, has, sendT, sendI, card, fin, tries, drops, late>>

\* A small message is handled.  It may pass pieces that are before it on the channel; "that was all" may not.
RSmall(j) ==
    /\ sr[j].k # "piece"
    /\ \A k \in 1..(j - 1) : sr[k].k = "piece"
    /\ (sr[j].k = "fin" /\ sr[j].i = 1) => j = 1
    /\ LET m == sr[j]
           mine == recvT # 0 /\ m.k = "fin" /\ (m.t = recvT \/ Bug = "mix")
           gate == held # None /\ Bug # "race"
           saved == mine /\ m.i = 1 /\ Len(got) = N
           waits == mine /\ m.i = 1 /\ Len(got) # N /\ gate
           short == mine /\ m.i = 1 /\ Len(got) # N /\ ~gate
       IN  /\ sr' = Without(sr, j)
           /\ card' = CASE m.k = "offer" -> "live"
                        [] m.k = "unoffer" /\ card # "none" -> "away"
                        [] OTHER -> card
           /\ fin' = IF waits THEN TRUE ELSE fin
           /\ recvT' = IF mine /\ ~waits THEN 0 ELSE recvT
           /\ saves' = IF saved THEN saves \cup {got} ELSE saves
           /\ odd' = (odd \/ short)
           /\ rs' = IF short THEN ROut(<<M("stop", recvT, 0)>>) ELSE rs
    /\ UNCHANGED <<link, sSees, rSees, has, sendT, sendI, got, held, tries, drops, late>>

RRecv == \E j \in 1..Len(sr) : RSmall(j)

\* R sees S leave: the download fails ("the sender left"), and the card goes away.
RLeave ==
    /\ rSees /\ ~link
    /\ rSees' = FALSE
    /\ recvT' = 0
    /\ held' = None
    /\ card' = IF card = "live" THEN "away" ELSE card
    /\ UNCHANGED <<link, sSees, sr, rs, has, sendT, sendI, got, fin, tries, drops, saves, odd, late>>

----------------------------------------------------------------------------
(* The connection *)

\* The connection dies, and what was on its way is lost.  Neither side knows yet.
Drop ==
    /\ link /\ drops < MaxDrops
    /\ drops' = drops + 1
    /\ link' = FALSE /\ sr' = <<>> /\ rs' = <<>>
    /\ UNCHANGED <<sSees, rSees, has, sendT, sendI, card, recvT, got, held, fin, tries, saves, odd, late>>

\* Both sides have seen the other leave, and now see it join: S offers its file again.
Rejoin ==
    /\ ~link /\ ~sSees /\ ~rSees
    /\ link' = TRUE /\ sSees' = TRUE /\ rSees' = TRUE
    /\ sr' = IF has THEN <<M("offer", 0, 0)>> ELSE <<>>
    /\ UNCHANGED <<rs, has, sendT, sendI, card, recvT, got, held, fin, tries, drops, saves, odd, late>>

Next == SRemove \/ SPiece \/ SFin \/ SFail \/ SRecv \/ SLeave
        \/ RDownload \/ RCancel \/ RTake \/ RGate \/ RRecv \/ RLeave
        \/ Drop \/ Rejoin

\* Messages are handled, S keeps sending, each side notices a dead connection, and it comes back.
Spec == Init /\ [][Next]_vars
        /\ WF_vars(SRecv) /\ WF_vars(RRecv) /\ WF_vars(RTake) /\ WF_vars(RGate)
        /\ WF_vars(SPiece \/ SFin) /\ WF_vars(SLeave) /\ WF_vars(RLeave) /\ WF_vars(Rejoin)

----------------------------------------------------------------------------

\* Whatever R saves is the whole file, every piece once and in order.
Integrity == saves \subseteq {Whole}

\* R never has to give up because the pieces did not add up.
NoOdd == ~odd

\* S sends a transfer only while R receives it, R's "stop" is on its way, or the connection is dead.
Wanted == sendT # 0 => (recvT = sendT \/ Has(rs, "stop", sendT) \/ ~link)

\* S never completes a transfer of a file it took back.
TakenBack == ~late

\* Every download ends: saved, cancelled or stopped with a reason.
Settles == (recvT # 0) ~> (recvT = 0)

\* An offered file can be downloaded, also after the connection came back.
Available == (link /\ has) ~> (card = "live" \/ ~has)

=============================================================================
