------------------------------ MODULE Printing ------------------------------
(***************************************************************************)
(* The printing protocol of Dropchat (`src/app.js`, "printing"), between  *)
(* one sender S, who offers one file, and one person P next to a printer. *)
(*                                                                         *)
(* S and P talk over one WebRTC connection with an ordered channel each   *)
(* way: `sp` (S to P) and `ps` (P to S).  The messages are the Trystero   *)
(* actions of the code:                                                    *)
(*                                                                         *)
(*   S to P   "offer"    the file exists (action `offer`)                  *)
(*            "unoffer"  S took the file back (`unoffer`)                  *)
(*            "print"    S asks P's printer to print it (`print`)          *)
(*            "data"     the whole file, then `fin {ok: true}`             *)
(*            "nofile"   `fin {ok: false}`: S no longer has the file       *)
(*   P to S   "on" "off" P shares a printer, or stopped (`printer`)        *)
(*            "want"     P fetches the file (`want`)                       *)
(*            "ok" "no"  the result of a request (`printed`)               *)
(*                                                                         *)
(* P's operator presses every button: "Get it ready", "Cancel" (during    *)
(* the fetch), "Print", "Yes, it printed", and the three ways to say no.  *)
(* A file that turns out not to be a PDF or a picture ends like "Cancel". *)
(*                                                                         *)
(* The connection can die and come back, MaxDrops times.  As in Trystero: *)
(* what was on its way is lost, a message sent to a dead connection is    *)
(* lost without a word, each side finds out by itself that the other is   *)
(* gone (`SLeave`, `PLeave`), and a side sees the peer join again, with   *)
(* the same id, only after it saw it leave.  All these messages are       *)
(* small, so each channel keeps their order.  The fetch of the file is    *)
(* one step here; `Transfer.tla` has it piece by piece.                    *)
(*                                                                         *)
(* `Bug` names one rule of the code to take out again, to show that the   *)
(* properties notice: "eager", "ghost", "linger" or "dead".  "none" is    *)
(* the code.                                                               *)
(***************************************************************************)
EXTENDS Naturals, Sequences

CONSTANTS
    MaxAsks,    \* print requests that S makes
    MaxDrops,   \* times the connection drops
    MaxToggles, \* times P presses "Share my printer" / "Stop sharing"
    Bug

VARIABLES
    link,     \* the connection is alive
    sSees,    \* S: P is in the room (`peers`)
    pSees,    \* P: S is in the room
    sp, ps,   \* the channels
    has,      \* S: the file is still offered (`myFiles`)
    knows,    \* S: P shares a printer (`printers`)
    ask,      \* S: the request, as the file card shows it
    asks,     \* S: requests made
    sharing,  \* P: `sharingPrinter`
    card,     \* P: the file card (`offerCards`): "none", "live" or "away"
    job,      \* P: the request on the card (`jobs`)
    toggles, drops,
    yes,      \* history: times the operator said "Yes, it printed"
    printed   \* history: times S's card said "Printed at ..."

vars == <<link, sSees, pSees, sp, ps, has, knows, ask, asks, sharing, card, job, toggles, drops, yes, printed>>

Jobs == {"none", "asked", "fetching", "ready", "dialog"}

TypeOK ==
    /\ link \in BOOLEAN /\ sSees \in BOOLEAN /\ pSees \in BOOLEAN /\ has \in BOOLEAN /\ knows \in BOOLEAN /\ sharing \in BOOLEAN
    /\ sp \in Seq({"offer", "unoffer", "print", "data", "nofile"})
    /\ ps \in Seq({"on", "off", "want", "ok", "no"})
    /\ ask \in {"none", "pending", "printed", "failed"}
    /\ card \in {"none", "live", "away"}
    /\ job \in Jobs
    /\ asks \in 0..MaxAsks /\ drops \in 0..MaxDrops /\ toggles \in 0..MaxToggles
    /\ yes \in Nat /\ printed \in Nat

Init ==
    /\ link = TRUE /\ sSees = TRUE /\ pSees = TRUE /\ sp = <<"offer">> /\ ps = <<>>
    /\ has = TRUE /\ knows = FALSE /\ ask = "none" /\ asks = 0
    /\ sharing = FALSE /\ card = "none" /\ job = "none"
    /\ toggles = 0 /\ drops = 0 /\ yes = 0 /\ printed = 0

\* What a side sends reaches the channel only if it thinks the peer is there and the connection is alive.
SOut(msgs) == IF sSees /\ link THEN sp \o msgs ELSE sp
POut(msgs) == IF pSees /\ link THEN ps \o msgs ELSE ps

----------------------------------------------------------------------------
(* The sender *)

\* "Remove": the file is taken back, and a request for it ends here at once.
SRemove ==
    /\ has
    /\ has' = FALSE
    /\ ask' = IF ask = "pending" THEN "failed" ELSE ask
    /\ sp' = SOut(<<"unoffer">>)
    /\ UNCHANGED <<link, sSees, pSees, ps, knows, asks, sharing, card, job, toggles, drops, yes, printed>>

\* "Print at P's": only on an offered file, when P shares, with no request open.
SAsk ==
    /\ sSees /\ has /\ knows /\ ask # "pending" /\ asks < MaxAsks
    /\ ask' = "pending"
    /\ asks' = asks + 1
    /\ sp' = SOut(<<"print">>)
    /\ UNCHANGED <<link, sSees, pSees, ps, has, knows, sharing, card, job, toggles, drops, yes, printed>>

SRecv ==
    /\ ps # <<>>
    /\ LET m == Head(ps)
           done == ask = "pending" /\ m \in {"ok", "no"}
       IN  /\ ps' = Tail(ps)
           /\ knows' = IF m = "on" THEN TRUE ELSE IF m = "off" THEN FALSE ELSE knows
           /\ sp' = IF m = "want" THEN SOut(<<IF has THEN "data" ELSE "nofile">>) ELSE sp
           /\ ask' = IF done THEN (IF m = "ok" THEN "printed" ELSE "failed") ELSE ask
           /\ printed' = IF done /\ m = "ok" THEN printed + 1 ELSE printed
    /\ UNCHANGED <<link, sSees, pSees, has, asks, sharing, card, job, toggles, drops, yes>>

----------------------------------------------------------------------------
(* The person at the printer *)

\* The share button.  Stopping declines the request on the card, unless Bug = "linger".
PShare ==
    /\ toggles < MaxToggles
    /\ toggles' = toggles + 1
    /\ sharing' = ~sharing
    /\ LET ends == sharing /\ job # "none" /\ Bug # "linger"
       IN  /\ job' = IF ends THEN "none" ELSE job
           /\ ps' = POut(IF ends THEN <<"no", "off">> ELSE <<IF sharing THEN "off" ELSE "on">>)
    /\ UNCHANGED <<link, sSees, pSees, sp, has, knows, ask, asks, card, drops, yes, printed>>

PRecv ==
    /\ sp # <<>>
    /\ LET m == Head(sp)
           fits == sharing /\ card = "live"
       IN  /\ sp' = Tail(sp)
           /\ card' = CASE m = "offer" /\ card = "none" -> "live"
                        \* The sender came back and offers the file again.
                        [] m = "offer" /\ card = "away" /\ Bug # "dead" -> "live"
                        [] m = "unoffer" /\ card # "none" -> "away"
                        [] OTHER -> card
           /\ job' = CASE m = "unoffer" /\ Bug # "ghost" -> "none"
                       [] m = "print" /\ fits /\ job = "none" -> "asked"
                       [] m = "data" /\ job = "fetching" -> "ready"
                       [] m = "nofile" /\ job = "fetching" -> "none"
                       [] OTHER -> job
           /\ ps' = IF \/ m = "print" /\ ~fits
                       \/ m = "nofile" /\ job = "fetching"
                    THEN POut(<<"no">>) ELSE ps
    /\ UNCHANGED <<link, sSees, pSees, has, knows, ask, asks, sharing, toggles, drops, yes, printed>>

Step(from, to, msgs) ==
    /\ job \in from
    /\ job' = to
    /\ ps' = POut(msgs)
    /\ UNCHANGED <<link, sSees, pSees, sp, has, knows, ask, asks, sharing, card, toggles, drops, printed>>

PReady   == Step({"asked"}, "fetching", <<"want">>) /\ UNCHANGED yes
PCancel  == Step({"fetching"}, "none", <<"no">>) /\ UNCHANGED yes
PDecline == Step({"asked", "ready", "dialog"}, "none", <<"no">>) /\ UNCHANGED yes
\* "Print" opens the browser's print dialog.  Only "Yes, it printed" tells S, unless Bug = "eager".
PPrint   == Step({"ready"}, "dialog", IF Bug = "eager" THEN <<"ok">> ELSE <<>>) /\ UNCHANGED yes
PYes     == Step({"dialog"}, "none", IF Bug = "eager" THEN <<>> ELSE <<"ok">>) /\ yes' = yes + 1

Operator == PReady \/ PCancel \/ PDecline \/ PPrint \/ PYes

----------------------------------------------------------------------------
(* The connection *)

\* S sees P leave: its request ends ("left before it printed"), and P's printer is forgotten.
SLeave ==
    /\ sSees /\ ~link
    /\ sSees' = FALSE
    /\ knows' = FALSE
    /\ ask' = IF ask = "pending" THEN "failed" ELSE ask
    /\ UNCHANGED <<link, pSees, sp, ps, has, asks, sharing, card, job, toggles, drops, yes, printed>>

\* P sees S leave: the card goes away, and the request on it with it.
PLeave ==
    /\ pSees /\ ~link
    /\ pSees' = FALSE
    /\ card' = IF card = "live" THEN "away" ELSE card
    /\ job' = "none"
    /\ UNCHANGED <<link, sSees, sp, ps, has, knows, ask, asks, sharing, toggles, drops, yes, printed>>

\* The connection dies, and what was on its way is lost.  Neither side knows yet.
Drop ==
    /\ link /\ drops < MaxDrops
    /\ drops' = drops + 1
    /\ link' = FALSE /\ sp' = <<>> /\ ps' = <<>>
    /\ UNCHANGED <<sSees, pSees, has, knows, ask, asks, sharing, card, job, toggles, yes, printed>>

\* Both sides have seen the other leave, and now see it join: S offers its file again, P announces its printer again.
Rejoin ==
    /\ ~link /\ ~sSees /\ ~pSees
    /\ link' = TRUE /\ sSees' = TRUE /\ pSees' = TRUE
    /\ sp' = IF has THEN <<"offer">> ELSE <<>>
    /\ ps' = IF sharing THEN <<"on">> ELSE <<>>
    /\ UNCHANGED <<has, knows, ask, asks, sharing, card, job, toggles, drops, yes, printed>>

Next == SRemove \/ SAsk \/ SRecv \/ SLeave \/ PShare \/ PRecv \/ Operator \/ PLeave \/ Drop \/ Rejoin

\* Messages are handled, the operator answers every request, each side notices a dead connection, and it comes back.
Spec == Init /\ [][Next]_vars
        /\ WF_vars(SRecv) /\ WF_vars(PRecv) /\ WF_vars(Operator)
        /\ WF_vars(SLeave) /\ WF_vars(PLeave) /\ WF_vars(Rejoin)

----------------------------------------------------------------------------
(* Properties *)

Has(q, m) == \E i \in 1..Len(q) : q[i] = m

\* S is told "printed" only when the operator said that it printed.
Agreement == printed <= yes

\* P never has a request for a file that it knows was taken back or lost.
JobHasFile == job # "none" => card = "live"

\* P never has a request while its printer is not shared.
OnlyWhileShared == job # "none" => sharing

\* Every request at P is one that S still waits for, or one that S just withdrew, or the connection is dead
\* and P does not know yet.  In that last case P can still print for someone who is gone.
Wanted == job # "none" => (ask = "pending" \/ Has(sp, "unoffer") \/ ~link)

\* Every request gets an answer.
Settles == (ask = "pending") ~> (ask # "pending")

\* A file that S offers can be reached at P, also after the connection came back.
Available == (link /\ has) ~> (card = "live" \/ ~has)

=============================================================================
