------------------------------ MODULE Transfer ------------------------------
(***************************************************************************)
(* File transfer in Dropchat (`src/app.js`, "files"): a sender S with one *)
(* file of N pieces, and the receivers in `Receivers`.  S has its own     *)
(* connection and its own transfers with each receiver; what they share   *)
(* is the file, which S can take back from all of them at once.  Below,   *)
(* R is any one receiver, and every variable but `has` is kept per        *)
(* receiver.                                                               *)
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
(*   R to S   want (t, i)        "Download": start transfer t after piece i  *)
(*            stop (t)           "Cancel", or R could not go on            *)
(*                                                                         *)
(* A download that breaks off because the connection died keeps what was *)
(* written (`kept`).  The next "Download" of that file, or the sender     *)
(* coming back, carries on: `want` says how many pieces R has, and S      *)
(* sends from the next one.  "Cancel", a failure of the disk and a file   *)
(* taken back throw away what was kept.                                    *)
(*                                                                         *)
(* `Bug` takes one rule out: "mix" (R ignores the transfer id), "silent"  *)
(* (S does not answer a `want` for a file it took back), "keep" (a        *)
(* transfer runs on after S took the file back), "race" (R counts the     *)
(* pieces the moment `fin` arrives, also with a piece still at the gate)  *)
(* or "restart" (S sends from the first piece although R asked to carry   *)
(* on).                                                                    *)
(***************************************************************************)
EXTENDS Naturals, Sequences

CONSTANTS Receivers, N, MaxTries, MaxDrops, Bug

VARIABLES
    link,    \* [r] the connection is alive
    sSees,   \* [r] S: R is in the room (`peers`)
    rSees,   \* [r] R: S is in the room
    sr, rs,  \* [r] the channels
    has,     \* S: the file is offered (`myFiles`)
    sendT,   \* [r] S: the transfer it sends to R, or 0 (`sends`)
    sendI,   \* [r] S: pieces of it sent
    card,    \* [r] R: the file card: "none", "live" or "away"
    recvT,   \* [r] R: the transfer it receives, or 0 (`recvs`)
    got,     \* [r] R: the piece numbers written so far, in order
    held,    \* [r] R: the piece that waits at the gate, or None
    fin,     \* [r] R: "that was all" came for `recvT`, and a piece was still at the gate
    kept,    \* [r] R: a transfer broke off, and what is in `got` can be carried on from
    tries,   \* [r]
    drops,
    saves,   \* history: what the receivers saved, each a sequence of piece numbers
    odd,     \* history: a receiver stopped with "Something odd came through" or "Only part of it arrived"
    late     \* history: S completed a transfer after it took the file back

vars == <<link, sSees, rSees, sr, rs, has, sendT, sendI, card, recvT, got, held, fin, kept,
          tries, drops, saves, odd, late>>

M(k, t, i) == [k |-> k, t |-> t, i |-> i]
None == M("none", 0, 0)
Has(q, k, t) == \E j \in 1..Len(q) : q[j].k = k /\ q[j].t = t
Without(q, j) == SubSeq(q, 1, j - 1) \o SubSeq(q, j + 1, Len(q))
Whole == [j \in 1..N |-> j]
All(v) == [r \in Receivers |-> v]

\* What a side sends reaches the channel only if it thinks the peer is there and the connection is alive.
SOut(r, msgs) == IF sSees[r] /\ link[r] THEN sr[r] \o msgs ELSE sr[r]
ROut(r, msgs) == IF rSees[r] /\ link[r] THEN rs[r] \o msgs ELSE rs[r]

Init ==
    /\ link = All(TRUE) /\ sSees = All(TRUE) /\ rSees = All(TRUE)
    /\ sr = All(<<M("offer", 0, 0)>>) /\ rs = All(<<>>)
    /\ has = TRUE /\ sendT = All(0) /\ sendI = All(0)
    /\ card = All("none") /\ recvT = All(0) /\ got = All(<<>>) /\ held = All(None) /\ fin = All(FALSE) /\ kept = All(FALSE)
    /\ tries = All(0) /\ drops = 0 /\ saves = {} /\ odd = FALSE /\ late = FALSE

----------------------------------------------------------------------------
(* The sender *)

\* "Remove".  Every transfer of the file stops, and each receiver is told why, unless Bug = "keep".
SRemove ==
    /\ has
    /\ has' = FALSE
    /\ LET stops(r) == sendT[r] # 0 /\ Bug # "keep"
       IN  /\ sendT' = [r \in Receivers |-> IF stops(r) THEN 0 ELSE sendT[r]]
           /\ sr' = [r \in Receivers |-> SOut(r, <<M("unoffer", 0, 0)>> \o
                        (IF stops(r) THEN <<M("fin", sendT[r], 0)>> ELSE <<>>))]
    /\ UNCHANGED <<link, sSees, rSees, rs, sendI, card, recvT, got, held, fin, tries, drops, saves, odd, late, kept>>

SPiece(r) ==
    /\ sendT[r] # 0 /\ sendI[r] < N
    /\ sendI' = [sendI EXCEPT ![r] = @ + 1]
    /\ sr' = [sr EXCEPT ![r] = SOut(r, <<M("piece", sendT[r], sendI[r] + 1)>>)]
    /\ UNCHANGED <<link, sSees, rSees, rs, has, sendT, card, recvT, got, held, fin, tries, drops, saves, odd, late, kept>>

SFin(r) ==
    /\ sendT[r] # 0 /\ sendI[r] = N
    /\ sr' = [sr EXCEPT ![r] = SOut(r, <<M("fin", sendT[r], 1)>>)]
    /\ sendT' = [sendT EXCEPT ![r] = 0]
    /\ late' = (late \/ ~has)
    /\ UNCHANGED <<link, sSees, rSees, rs, has, sendI, card, recvT, got, held, fin, tries, drops, saves, odd, kept>>

\* The file can no longer be read on S's computer.
SFail(r) ==
    /\ sendT[r] # 0
    /\ sr' = [sr EXCEPT ![r] = SOut(r, <<M("fin", sendT[r], 0)>>)]
    /\ sendT' = [sendT EXCEPT ![r] = 0]
    /\ UNCHANGED <<link, sSees, rSees, rs, has, sendI, card, recvT, got, held, fin, tries, drops, saves, odd, late, kept>>

SRecv(r) ==
    /\ rs[r] # <<>>
    /\ LET m == Head(rs[r])
           starts == m.k = "want" /\ has
       IN  /\ rs' = [rs EXCEPT ![r] = Tail(@)]
           /\ sendT' = [sendT EXCEPT ![r] = IF starts THEN m.t ELSE IF m.k = "stop" /\ m.t = @ THEN 0 ELSE @]
           /\ sendI' = [sendI EXCEPT ![r] = IF starts THEN (IF Bug = "restart" THEN 0 ELSE m.i) ELSE @]
           /\ sr' = IF m.k = "want" /\ ~has /\ Bug # "silent"
                    THEN [sr EXCEPT ![r] = SOut(r, <<M("fin", m.t, 0)>>)] ELSE sr
    /\ UNCHANGED <<link, sSees, rSees, has, card, recvT, got, held, fin, tries, drops, saves, odd, late, kept>>

\* S sees R leave: what it was sending to R ends ("left before it finished").
SLeave(r) ==
    /\ sSees[r] /\ ~link[r]
    /\ sSees' = [sSees EXCEPT ![r] = FALSE]
    /\ sendT' = [sendT EXCEPT ![r] = 0]
    /\ UNCHANGED <<link, rSees, sr, rs, has, sendI, card, recvT, got, held, fin, tries, drops, saves, odd, late, kept>>

----------------------------------------------------------------------------
(* A receiver *)

\* "Download", "Try again" or "Download again": a new transfer with a new id.
RDownload(r) ==
    /\ rSees[r] /\ card[r] = "live" /\ recvT[r] = 0 /\ tries[r] < MaxTries
    /\ tries' = [tries EXCEPT ![r] = @ + 1]
    /\ recvT' = [recvT EXCEPT ![r] = tries[r] + 1]
    /\ got' = [got EXCEPT ![r] = IF kept[r] THEN @ ELSE <<>>]
    /\ kept' = [kept EXCEPT ![r] = FALSE]
    /\ fin' = [fin EXCEPT ![r] = FALSE]
    /\ rs' = [rs EXCEPT ![r] = ROut(r, <<M("want", tries[r] + 1, IF kept[r] THEN Len(got[r]) ELSE 0)>>)]
    /\ UNCHANGED <<link, sSees, rSees, sr, has, sendT, sendI, card, held, drops, saves, odd, late>>

\* "Cancel", or the file could not be written: R stops and tells S to stop.
RCancel(r) ==
    /\ recvT[r] # 0
    /\ rs' = [rs EXCEPT ![r] = ROut(r, <<M("stop", recvT[r], 0)>>)]
    /\ recvT' = [recvT EXCEPT ![r] = 0]
    /\ UNCHANGED <<link, sSees, rSees, sr, has, sendT, sendI, card, got, held, fin, tries, drops, saves, odd, late, kept>>

\* A piece comes off the channel and waits at the gate.
RTake(r) ==
    /\ sr[r] # <<>> /\ Head(sr[r]).k = "piece" /\ held[r] = None
    /\ held' = [held EXCEPT ![r] = Head(sr[r])]
    /\ sr' = [sr EXCEPT ![r] = Tail(@)]
    /\ UNCHANGED <<link, sSees, rSees, rs, has, sendT, sendI, card, recvT, got, fin, tries, drops, saves, odd, late, kept>>

\* The gate opens: the piece is written, and counted.
RGate(r) ==
    /\ held[r] # None
    /\ held' = [held EXCEPT ![r] = None]
    /\ LET mine == recvT[r] # 0 /\ (held[r].t = recvT[r] \/ Bug = "mix")
           more == Append(got[r], held[r].i)
           over == mine /\ Len(more) > N
           saved == mine /\ fin[r] /\ Len(more) = N
           short == mine /\ fin[r] /\ Len(more) < N
       IN  /\ got' = IF mine THEN [got EXCEPT ![r] = more] ELSE got
           /\ recvT' = IF over \/ saved \/ short THEN [recvT EXCEPT ![r] = 0] ELSE recvT
           /\ saves' = IF saved THEN saves \cup {more} ELSE saves
           /\ odd' = (odd \/ over \/ short)
           /\ rs' = IF over \/ short THEN [rs EXCEPT ![r] = ROut(r, <<M("stop", recvT[r], 0)>>)] ELSE rs
    /\ UNCHANGED <<link, sSees, rSees, sr, has, sendT, sendI, card, fin, tries, drops, late, kept>>

\* A small message is handled.  It may pass pieces that are before it on the channel; "that was all" may not.
RSmall(r, j) ==
    /\ sr[r][j].k # "piece"
    /\ \A k \in 1..(j - 1) : sr[r][k].k = "piece"
    /\ (sr[r][j].k = "fin" /\ sr[r][j].i = 1) => j = 1
    /\ LET m == sr[r][j]
           mine == recvT[r] # 0 /\ m.k = "fin" /\ (m.t = recvT[r] \/ Bug = "mix")
           gate == held[r] # None /\ Bug # "race"
           saved == mine /\ m.i = 1 /\ Len(got[r]) = N
           waits == mine /\ m.i = 1 /\ Len(got[r]) # N /\ gate
           short == mine /\ m.i = 1 /\ Len(got[r]) # N /\ ~gate
       IN  /\ sr' = [sr EXCEPT ![r] = Without(@, j)]
           /\ card' = [card EXCEPT ![r] = CASE m.k = "offer" -> "live"
                                            [] m.k = "unoffer" /\ @ # "none" -> "away"
                                            [] OTHER -> @]
           /\ fin' = IF waits THEN [fin EXCEPT ![r] = TRUE] ELSE fin
           /\ kept' = IF m.k = "unoffer" THEN [kept EXCEPT ![r] = FALSE] ELSE kept
           /\ recvT' = IF mine /\ ~waits THEN [recvT EXCEPT ![r] = 0] ELSE recvT
           /\ saves' = IF saved THEN saves \cup {got[r]} ELSE saves
           /\ odd' = (odd \/ short)
           /\ rs' = IF short THEN [rs EXCEPT ![r] = ROut(r, <<M("stop", recvT[r], 0)>>)] ELSE rs
    /\ UNCHANGED <<link, sSees, rSees, has, sendT, sendI, got, held, tries, drops, late>>

RRecv(r) == \E j \in 1..Len(sr[r]) : RSmall(r, j)

\* R sees S leave: the download fails ("the sender left"), and the card goes away.
RLeave(r) ==
    /\ rSees[r] /\ ~link[r]
    /\ rSees' = [rSees EXCEPT ![r] = FALSE]
    /\ recvT' = [recvT EXCEPT ![r] = 0]
    /\ kept' = [kept EXCEPT ![r] = @ \/ recvT[r] # 0]
    /\ held' = [held EXCEPT ![r] = None]
    /\ card' = [card EXCEPT ![r] = IF @ = "live" THEN "away" ELSE @]
    /\ UNCHANGED <<link, sSees, sr, rs, has, sendT, sendI, got, fin, tries, drops, saves, odd, late>>

----------------------------------------------------------------------------
(* The connections *)

\* A connection dies, and what was on its way is lost.  Neither side knows yet.
Drop(r) ==
    /\ link[r] /\ drops < MaxDrops
    /\ drops' = drops + 1
    /\ link' = [link EXCEPT ![r] = FALSE]
    /\ sr' = [sr EXCEPT ![r] = <<>>] /\ rs' = [rs EXCEPT ![r] = <<>>]
    /\ UNCHANGED <<sSees, rSees, has, sendT, sendI, card, recvT, got, held, fin, tries, saves, odd, late, kept>>

\* Both sides have seen the other leave, and now see it join: S offers its file again.
Rejoin(r) ==
    /\ ~link[r] /\ ~sSees[r] /\ ~rSees[r]
    /\ link' = [link EXCEPT ![r] = TRUE]
    /\ sSees' = [sSees EXCEPT ![r] = TRUE] /\ rSees' = [rSees EXCEPT ![r] = TRUE]
    /\ sr' = [sr EXCEPT ![r] = IF has THEN <<M("offer", 0, 0)>> ELSE <<>>]
    /\ UNCHANGED <<rs, has, sendT, sendI, card, recvT, got, held, fin, tries, drops, saves, odd, late, kept>>

Next == \/ SRemove
        \/ \E r \in Receivers :
            \/ SPiece(r) \/ SFin(r) \/ SFail(r) \/ SRecv(r) \/ SLeave(r)
            \/ RDownload(r) \/ RCancel(r) \/ RTake(r) \/ RGate(r) \/ RRecv(r) \/ RLeave(r)
            \/ Drop(r) \/ Rejoin(r)

\* Messages are handled, S keeps sending, each side notices a dead connection, and it comes back.
Spec == Init /\ [][Next]_vars
        /\ \A r \in Receivers :
            /\ WF_vars(SRecv(r)) /\ WF_vars(RRecv(r)) /\ WF_vars(RTake(r)) /\ WF_vars(RGate(r))
            /\ WF_vars(SPiece(r) \/ SFin(r)) /\ WF_vars(SLeave(r)) /\ WF_vars(RLeave(r)) /\ WF_vars(Rejoin(r))

----------------------------------------------------------------------------

\* Whatever a receiver saves is the whole file, every piece once and in order.
Integrity == saves \subseteq {Whole}

\* A receiver never has to give up because the pieces did not add up.
NoOdd == ~odd

\* S sends a transfer only while R receives it, R's "stop" is on its way, or the connection is dead.
Wanted == \A r \in Receivers :
    sendT[r] # 0 => (recvT[r] = sendT[r] \/ Has(rs[r], "stop", sendT[r]) \/ ~link[r])

\* S never completes a transfer of a file it took back.
TakenBack == ~late

\* Every download ends: saved, cancelled or stopped with a reason.
Settles == \A r \in Receivers : (recvT[r] # 0) ~> (recvT[r] = 0)

\* An offered file can be downloaded, also after the connection came back.
Available == \A r \in Receivers : (link[r] /\ has) ~> (card[r] = "live" \/ ~has)

=============================================================================
