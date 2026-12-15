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
(* The connection can drop and come back, MaxDrops times; both sides see  *)
(* the peer leave and join at once.  The transfer is one step, and the    *)
(* check of the file's bytes is left out.                                  *)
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
    up,       \* the connection is up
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

vars == <<up, sp, ps, has, knows, ask, asks, sharing, card, job, toggles, drops, yes, printed>>

Jobs == {"none", "asked", "fetching", "ready", "dialog"}

TypeOK ==
    /\ up \in BOOLEAN /\ has \in BOOLEAN /\ knows \in BOOLEAN /\ sharing \in BOOLEAN
    /\ sp \in Seq({"offer", "unoffer", "print", "data", "nofile"})
    /\ ps \in Seq({"on", "off", "want", "ok", "no"})
    /\ ask \in {"none", "pending", "printed", "failed"}
    /\ card \in {"none", "live", "away"}
    /\ job \in Jobs
    /\ asks \in 0..MaxAsks /\ drops \in 0..MaxDrops /\ toggles \in 0..MaxToggles
    /\ yes \in Nat /\ printed \in Nat

Init ==
    /\ up = TRUE /\ sp = <<"offer">> /\ ps = <<>>
    /\ has = TRUE /\ knows = FALSE /\ ask = "none" /\ asks = 0
    /\ sharing = FALSE /\ card = "none" /\ job = "none"
    /\ toggles = 0 /\ drops = 0 /\ yes = 0 /\ printed = 0

----------------------------------------------------------------------------
(* The sender *)

\* "Remove": the file is taken back, and a request for it ends here at once.
SRemove ==
    /\ has
    /\ has' = FALSE
    /\ ask' = IF ask = "pending" THEN "failed" ELSE ask
    /\ sp' = IF up THEN Append(sp, "unoffer") ELSE sp
    /\ UNCHANGED <<up, ps, knows, asks, sharing, card, job, toggles, drops, yes, printed>>

\* "Print at P's": only on an offered file, when P shares, with no request open.
SAsk ==
    /\ up /\ has /\ knows /\ ask # "pending" /\ asks < MaxAsks
    /\ ask' = "pending"
    /\ asks' = asks + 1
    /\ sp' = Append(sp, "print")
    /\ UNCHANGED <<up, ps, has, knows, sharing, card, job, toggles, drops, yes, printed>>

SRecv ==
    /\ ps # <<>>
    /\ LET m == Head(ps)
           done == ask = "pending" /\ m \in {"ok", "no"}
       IN  /\ ps' = Tail(ps)
           /\ knows' = IF m = "on" THEN TRUE ELSE IF m = "off" THEN FALSE ELSE knows
           /\ sp' = IF m = "want" THEN Append(sp, IF has THEN "data" ELSE "nofile") ELSE sp
           /\ ask' = IF done THEN (IF m = "ok" THEN "printed" ELSE "failed") ELSE ask
           /\ printed' = IF done /\ m = "ok" THEN printed + 1 ELSE printed
    /\ UNCHANGED <<up, has, asks, sharing, card, job, toggles, drops, yes>>

----------------------------------------------------------------------------
(* The person at the printer *)

\* The share button.  Stopping declines the request on the card, unless Bug = "linger".
PShare ==
    /\ toggles < MaxToggles
    /\ toggles' = toggles + 1
    /\ sharing' = ~sharing
    /\ LET ends == sharing /\ job # "none" /\ Bug # "linger"
       IN  /\ job' = IF ends THEN "none" ELSE job
           /\ ps' = IF ~up THEN ps
                    ELSE IF ends THEN ps \o <<"no", "off">>
                    ELSE Append(ps, IF sharing THEN "off" ELSE "on")
    /\ UNCHANGED <<up, sp, has, knows, ask, asks, card, drops, yes, printed>>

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
                    THEN Append(ps, "no") ELSE ps
    /\ UNCHANGED <<up, has, knows, ask, asks, sharing, toggles, drops, yes, printed>>

Step(from, to, msgs) ==
    /\ job \in from
    /\ job' = to
    /\ ps' = ps \o msgs
    /\ UNCHANGED <<up, sp, has, knows, ask, asks, sharing, card, toggles, drops, printed>>

PReady   == Step({"asked"}, "fetching", <<"want">>) /\ UNCHANGED yes
PCancel  == Step({"fetching"}, "none", <<"no">>) /\ UNCHANGED yes
PDecline == Step({"asked", "ready", "dialog"}, "none", <<"no">>) /\ UNCHANGED yes
\* "Print" opens the browser's print dialog.  Only "Yes, it printed" tells S, unless Bug = "eager".
PPrint   == Step({"ready"}, "dialog", IF Bug = "eager" THEN <<"ok">> ELSE <<>>) /\ UNCHANGED yes
PYes     == Step({"dialog"}, "none", IF Bug = "eager" THEN <<>> ELSE <<"ok">>) /\ yes' = yes + 1

Operator == PReady \/ PCancel \/ PDecline \/ PPrint \/ PYes

----------------------------------------------------------------------------
(* The connection *)

\* Both sides see the peer leave: S's request ends, P's card goes away and its request with it.
Drop ==
    /\ up /\ drops < MaxDrops
    /\ drops' = drops + 1
    /\ up' = FALSE /\ sp' = <<>> /\ ps' = <<>>
    /\ knows' = FALSE
    /\ ask' = IF ask = "pending" THEN "failed" ELSE ask
    /\ card' = IF card = "live" THEN "away" ELSE card
    /\ job' = "none"
    /\ UNCHANGED <<has, asks, sharing, toggles, yes, printed>>

\* Both sides see the peer join: S offers its file again, P announces its printer again.
Rejoin ==
    /\ ~up
    /\ up' = TRUE
    /\ sp' = IF has THEN <<"offer">> ELSE <<>>
    /\ ps' = IF sharing THEN <<"on">> ELSE <<>>
    /\ UNCHANGED <<has, knows, ask, asks, sharing, card, job, toggles, drops, yes, printed>>

Next == SRemove \/ SAsk \/ SRecv \/ PShare \/ PRecv \/ Operator \/ Drop \/ Rejoin

\* Messages arrive, a dropped connection comes back, and the operator answers every request.
Spec == Init /\ [][Next]_vars
        /\ WF_vars(SRecv) /\ WF_vars(PRecv) /\ WF_vars(Operator) /\ WF_vars(Rejoin)

----------------------------------------------------------------------------
(* Properties *)

Has(q, m) == \E i \in 1..Len(q) : q[i] = m

\* S is told "printed" only when the operator said that it printed.
Agreement == printed <= yes

\* P never has a request for a file that it knows was taken back or lost.
JobHasFile == job # "none" => card = "live"

\* P never has a request while its printer is not shared.
OnlyWhileShared == job # "none" => sharing

\* Every request at P is one that S still waits for, or one that S just withdrew.
Wanted == job # "none" => (ask = "pending" \/ Has(sp, "unoffer"))

\* Every request gets an answer.
Settles == (ask = "pending") ~> (ask # "pending")

\* A file that S offers can be reached at P, also after the connection came back.
Available == (up /\ has) ~> (card = "live" \/ ~has)

=============================================================================
