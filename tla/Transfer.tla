------------------------------ MODULE Transfer ------------------------------
(***************************************************************************)
(* File transfer in Dropchat (`src/app.js`, "files"), between a sender S  *)
(* with one file of N pieces and a receiver R.                            *)
(*                                                                         *)
(* Two ordered channels, `sr` (S to R) and `rs` (R to S), carry the       *)
(* Trystero actions of the code.  Every message is [k, t, i]: its kind,   *)
(* the transfer it belongs to, and a piece number or a yes/no.            *)
(*                                                                         *)
(*   S to R   offer, unoffer     the file exists; S took it back           *)
(*            piece (t, i)       piece i of transfer t                     *)
(*            fin (t, 1 or 0)    transfer t is complete, or S gave it up   *)
(*   R to S   want (t)           "Download": start transfer t              *)
(*            stop (t)           "Cancel"                                  *)
(*                                                                         *)
(* R starts a transfer with a new id each time, so pieces of a cancelled  *)
(* transfer cannot land in the next one.  R saves the file when `fin`     *)
(* arrives and the count of pieces is N.  The connection can drop and     *)
(* come back; both sides see it at once, and S then offers the file       *)
(* again.                                                                  *)
(*                                                                         *)
(* `Bug` takes one rule out: "mix" (R ignores the transfer id), "silent"  *)
(* (S does not answer a `want` for a file it took back) or "keep" (a      *)
(* transfer runs on after S took the file back).                          *)
(***************************************************************************)
EXTENDS Naturals, Sequences

CONSTANTS N, MaxTries, MaxDrops, Bug

VARIABLES
    up, sr, rs,
    has,     \* S: the file is offered (`myFiles`)
    sendT,   \* S: the transfer it sends, or 0 (`sends`)
    sendI,   \* S: pieces of it sent
    card,    \* R: the file card: "none", "live" or "away"
    recvT,   \* R: the transfer it receives, or 0 (`recvs`)
    got,     \* R: the piece numbers written so far, in order
    tries,   \* R: transfers started
    drops,
    saves,   \* history: what R saved, each a sequence of piece numbers
    odd,     \* history: R stopped with "Something odd came through" or "Only part of it arrived"
    late     \* history: S completed a transfer after it took the file back

vars == <<up, sr, rs, has, sendT, sendI, card, recvT, got, tries, drops, saves, odd, late>>

M(k, t, i) == [k |-> k, t |-> t, i |-> i]
Has(q, k, t) == \E j \in 1..Len(q) : q[j].k = k /\ q[j].t = t
Whole == [j \in 1..N |-> j]

Init ==
    /\ up = TRUE /\ sr = <<M("offer", 0, 0)>> /\ rs = <<>>
    /\ has = TRUE /\ sendT = 0 /\ sendI = 0
    /\ card = "none" /\ recvT = 0 /\ got = <<>> /\ tries = 0
    /\ drops = 0 /\ saves = {} /\ odd = FALSE /\ late = FALSE

----------------------------------------------------------------------------
(* The sender *)

\* "Remove".  A transfer of the file stops, and R is told why, unless Bug = "keep".
SRemove ==
    /\ has
    /\ has' = FALSE
    /\ LET stops == sendT # 0 /\ Bug # "keep"
       IN  /\ sendT' = IF stops THEN 0 ELSE sendT
           /\ sr' = IF ~up THEN sr
                    ELSE sr \o <<M("unoffer", 0, 0)>> \o (IF stops THEN <<M("fin", sendT, 0)>> ELSE <<>>)
    /\ UNCHANGED <<up, rs, sendI, card, recvT, got, tries, drops, saves, odd, late>>

SPiece ==
    /\ sendT # 0 /\ sendI < N
    /\ sendI' = sendI + 1
    /\ sr' = Append(sr, M("piece", sendT, sendI + 1))
    /\ UNCHANGED <<up, rs, has, sendT, card, recvT, got, tries, drops, saves, odd, late>>

SFin ==
    /\ sendT # 0 /\ sendI = N
    /\ sr' = Append(sr, M("fin", sendT, 1))
    /\ sendT' = 0
    /\ late' = (late \/ ~has)
    /\ UNCHANGED <<up, rs, has, sendI, card, recvT, got, tries, drops, saves, odd>>

SRecv ==
    /\ rs # <<>>
    /\ LET m == Head(rs)
           starts == m.k = "want" /\ has
       IN  /\ rs' = Tail(rs)
           /\ sendT' = IF starts THEN m.t ELSE IF m.k = "stop" /\ m.t = sendT THEN 0 ELSE sendT
           /\ sendI' = IF starts THEN 0 ELSE sendI
           /\ sr' = IF m.k = "want" /\ ~has /\ Bug # "silent" THEN Append(sr, M("fin", m.t, 0)) ELSE sr
    /\ UNCHANGED <<up, has, card, recvT, got, tries, drops, saves, odd, late>>

----------------------------------------------------------------------------
(* The receiver *)

\* "Download", "Try again" or "Download again": a new transfer with a new id.
RDownload ==
    /\ up /\ card = "live" /\ recvT = 0 /\ tries < MaxTries
    /\ tries' = tries + 1
    /\ recvT' = tries + 1
    /\ got' = <<>>
    /\ rs' = Append(rs, M("want", tries + 1, 0))
    /\ UNCHANGED <<up, sr, has, sendT, sendI, card, drops, saves, odd, late>>

RCancel ==
    /\ recvT # 0
    /\ rs' = Append(rs, M("stop", recvT, 0))
    /\ recvT' = 0
    /\ UNCHANGED <<up, sr, has, sendT, sendI, card, got, tries, drops, saves, odd, late>>

RRecv ==
    /\ sr # <<>>
    /\ LET m == Head(sr)
           mine == recvT # 0 /\ (m.t = recvT \/ Bug = "mix")
           more == Append(got, m.i)
           over == mine /\ m.k = "piece" /\ Len(more) > N
           short == mine /\ m.k = "fin" /\ m.i = 1 /\ Len(got) # N
           saved == mine /\ m.k = "fin" /\ m.i = 1 /\ Len(got) = N
           ends == over \/ (mine /\ m.k = "fin")
       IN  /\ sr' = Tail(sr)
           /\ card' = CASE m.k = "offer" -> "live"
                        [] m.k = "unoffer" /\ card # "none" -> "away"
                        [] OTHER -> card
           /\ got' = IF mine /\ m.k = "piece" THEN more ELSE got
           /\ recvT' = IF ends THEN 0 ELSE recvT
           /\ saves' = IF saved THEN saves \cup {got} ELSE saves
           /\ odd' = (odd \/ over \/ short)
    /\ UNCHANGED <<up, rs, has, sendT, sendI, tries, drops, late>>

----------------------------------------------------------------------------
(* The connection *)

Drop ==
    /\ up /\ drops < MaxDrops
    /\ drops' = drops + 1
    /\ up' = FALSE /\ sr' = <<>> /\ rs' = <<>>
    /\ sendT' = 0 /\ recvT' = 0
    /\ card' = IF card = "live" THEN "away" ELSE card
    /\ UNCHANGED <<has, sendI, got, tries, saves, odd, late>>

Rejoin ==
    /\ ~up
    /\ up' = TRUE
    /\ sr' = IF has THEN <<M("offer", 0, 0)>> ELSE <<>>
    /\ UNCHANGED <<rs, has, sendT, sendI, card, recvT, got, tries, drops, saves, odd, late>>

Next == SRemove \/ SPiece \/ SFin \/ SRecv \/ RDownload \/ RCancel \/ RRecv \/ Drop \/ Rejoin

Spec == Init /\ [][Next]_vars
        /\ WF_vars(SRecv) /\ WF_vars(RRecv) /\ WF_vars(SPiece \/ SFin) /\ WF_vars(Rejoin)

----------------------------------------------------------------------------

\* Whatever R saves is the whole file, every piece once and in order.
Integrity == saves \subseteq {Whole}

\* R never has to give up because the pieces did not add up.
NoOdd == ~odd

\* S sends a transfer only while R receives it, or while R's "stop" is on its way.
Wanted == sendT # 0 => (recvT = sendT \/ Has(rs, "stop", sendT))

\* S never completes a transfer of a file it took back.
TakenBack == ~late

\* Every download ends: saved, cancelled or stopped with a reason.
Settles == (recvT # 0) ~> (recvT = 0)

\* An offered file can be downloaded, also after the connection came back.
Available == (up /\ has) ~> (card = "live" \/ ~has)

=============================================================================
