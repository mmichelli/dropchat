------------------------------ MODULE Printing ------------------------------
(***************************************************************************)
(* The printing protocol of Dropchat (`src/app.js`, "printing"), between  *)
(* the people in `Senders`, who each offer one file, and the people in    *)
(* `Printers`, who each sit next to a printer.                            *)
(*                                                                         *)
(* Every sender S and printer P have their own WebRTC connection, with an *)
(* ordered channel each way: `sp` (S to P) and `ps` (P to S).  Nearly all *)
(* variables are kept per connection `c`, a pair of a sender and a        *)
(* printer.  Two things are shared: a sender's file (`has`), which it     *)
(* takes back from every printer at once, and a printer's share button    *)
(* (`sharing`), which ends the requests of every sender at once.          *)
(*                                                                         *)
(* The messages are the Trystero actions of the code:                     *)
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
(* The name and type that S gives for a file are not trusted: when the    *)
(* file has arrived P looks at its first bytes (`real`), and one that is  *)
(* not a PDF or a picture is refused and never reaches the printer.       *)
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
(* properties notice: "eager", "ghost", "linger", "dead" or "trust".       *)
(* "none" is the code.                                                     *)
(***************************************************************************)
EXTENDS Naturals, Sequences

CONSTANTS
    Senders, Printers,
    MaxAsks,    \* print requests that are made
    MaxDrops,   \* times a connection drops
    MaxToggles, \* times "Share my printer" / "Stop sharing" is pressed
    Bug

Pairs == Senders \X Printers
S(c) == c[1]
P(c) == c[2]

VARIABLES
    link,     \* [c] the connection is alive
    sSees,    \* [c] S: P is in the room (`peers`)
    pSees,    \* [c] P: S is in the room
    sp, ps,   \* [c] the channels
    has,      \* [s] the file is still offered (`myFiles`)
    real,     \* [s] the file really is a PDF or a picture
    knows,    \* [c] S: P shares a printer (`printers`)
    ask,      \* [c] S: the request to P, as the file card shows it
    asks,     \* requests made
    sharing,  \* [p] `sharingPrinter`
    card,     \* [c] P: the card of S's file (`offerCards`): "none", "live" or "away"
    job,      \* [c] P: the request on that card (`jobs`)
    toggles, drops,
    yes,      \* [c] history: times P's operator said "Yes, it printed"
    printed   \* [c] history: times S's card said "Printed at P's"

vars == <<link, sSees, pSees, sp, ps, has, real, knows, ask, asks, sharing, card, job, toggles, drops, yes, printed>>

Jobs == {"none", "asked", "fetching", "ready", "dialog"}
All(v) == [c \in Pairs |-> v]

TypeOK ==
    /\ link \in [Pairs -> BOOLEAN] /\ sSees \in [Pairs -> BOOLEAN] /\ pSees \in [Pairs -> BOOLEAN]
    /\ has \in [Senders -> BOOLEAN] /\ real \in [Senders -> BOOLEAN]
    /\ knows \in [Pairs -> BOOLEAN] /\ sharing \in [Printers -> BOOLEAN]
    /\ \A c \in Pairs :
        /\ sp[c] \in Seq({"offer", "unoffer", "print", "data", "nofile"})
        /\ ps[c] \in Seq({"on", "off", "want", "ok", "no"})
        /\ ask[c] \in {"none", "pending", "printed", "failed"}
        /\ card[c] \in {"none", "live", "away"}
        /\ job[c] \in Jobs
        /\ yes[c] \in Nat /\ printed[c] \in Nat
    /\ asks \in 0..MaxAsks /\ drops \in 0..MaxDrops /\ toggles \in 0..MaxToggles

Init ==
    /\ link = All(TRUE) /\ sSees = All(TRUE) /\ pSees = All(TRUE)
    /\ sp = All(<<"offer">>) /\ ps = All(<<>>)
    /\ has = [s \in Senders |-> TRUE] /\ real \in [Senders -> BOOLEAN]
    /\ knows = All(FALSE) /\ ask = All("none") /\ asks = 0
    /\ sharing = [p \in Printers |-> FALSE] /\ card = All("none") /\ job = All("none")
    /\ toggles = 0 /\ drops = 0 /\ yes = All(0) /\ printed = All(0)

\* What a side sends reaches the channel only if it thinks the peer is there and the connection is alive.
SOut(c, msgs) == IF sSees[c] /\ link[c] THEN sp[c] \o msgs ELSE sp[c]
POut(c, msgs) == IF pSees[c] /\ link[c] THEN ps[c] \o msgs ELSE ps[c]

----------------------------------------------------------------------------
(* A sender *)

\* "Remove": the file is taken back from everyone, and every request for it ends here at once.
SRemove(s) ==
    /\ has[s]
    /\ has' = [has EXCEPT ![s] = FALSE]
    /\ ask' = [c \in Pairs |-> IF S(c) = s /\ ask[c] = "pending" THEN "failed" ELSE ask[c]]
    /\ sp' = [c \in Pairs |-> IF S(c) = s THEN SOut(c, <<"unoffer">>) ELSE sp[c]]
    /\ UNCHANGED <<link, sSees, pSees, ps, real, knows, asks, sharing, card, job, toggles, drops, yes, printed>>

\* "Print at P's": only on an offered file, when P shares, with no request to P open.
SAsk(c) ==
    /\ sSees[c] /\ has[S(c)] /\ knows[c] /\ ask[c] # "pending" /\ asks < MaxAsks
    /\ ask' = [ask EXCEPT ![c] = "pending"]
    /\ asks' = asks + 1
    /\ sp' = [sp EXCEPT ![c] = SOut(c, <<"print">>)]
    /\ UNCHANGED <<link, sSees, pSees, ps, has, real, knows, sharing, card, job, toggles, drops, yes, printed>>

SRecv(c) ==
    /\ ps[c] # <<>>
    /\ LET m == Head(ps[c])
           done == ask[c] = "pending" /\ m \in {"ok", "no"}
       IN  /\ ps' = [ps EXCEPT ![c] = Tail(@)]
           /\ knows' = [knows EXCEPT ![c] = IF m = "on" THEN TRUE ELSE IF m = "off" THEN FALSE ELSE @]
           /\ sp' = IF m = "want" THEN [sp EXCEPT ![c] = SOut(c, <<IF has[S(c)] THEN "data" ELSE "nofile">>)] ELSE sp
           /\ ask' = IF done THEN [ask EXCEPT ![c] = IF m = "ok" THEN "printed" ELSE "failed"] ELSE ask
           /\ printed' = IF done /\ m = "ok" THEN [printed EXCEPT ![c] = @ + 1] ELSE printed
    /\ UNCHANGED <<link, sSees, pSees, has, real, asks, sharing, card, job, toggles, drops, yes>>

----------------------------------------------------------------------------
(* A person at a printer *)

\* The share button.  Stopping declines every request P has, unless Bug = "linger".
PShare(p) ==
    /\ toggles < MaxToggles
    /\ toggles' = toggles + 1
    /\ sharing' = [sharing EXCEPT ![p] = ~@]
    /\ LET ends(c) == sharing[p] /\ job[c] # "none" /\ Bug # "linger"
       IN  /\ job' = [c \in Pairs |-> IF P(c) = p /\ ends(c) THEN "none" ELSE job[c]]
           /\ ps' = [c \in Pairs |-> IF P(c) # p THEN ps[c]
                        ELSE POut(c, IF ends(c) THEN <<"no", "off">> ELSE <<IF sharing[p] THEN "off" ELSE "on">>)]
    /\ UNCHANGED <<link, sSees, pSees, sp, has, real, knows, ask, asks, card, drops, yes, printed>>

PRecv(c) ==
    /\ sp[c] # <<>>
    /\ LET m == Head(sp[c])
           fits == sharing[P(c)] /\ card[c] = "live"
           \* The file has arrived: P looks at what it really is.
           good == real[S(c)] \/ Bug = "trust"
       IN  /\ sp' = [sp EXCEPT ![c] = Tail(@)]
           /\ card' = [card EXCEPT ![c] =
                        CASE m = "offer" /\ @ = "none" -> "live"
                          \* The sender came back and offers the file again.
                          [] m = "offer" /\ @ = "away" /\ Bug # "dead" -> "live"
                          [] m = "unoffer" /\ @ # "none" -> "away"
                          [] OTHER -> @]
           /\ job' = [job EXCEPT ![c] =
                        CASE m = "unoffer" /\ Bug # "ghost" -> "none"
                          [] m = "print" /\ fits /\ @ = "none" -> "asked"
                          [] m = "data" /\ @ = "fetching" -> IF good THEN "ready" ELSE "none"
                          [] m = "nofile" /\ @ = "fetching" -> "none"
                          [] OTHER -> @]
           /\ ps' = IF \/ m = "print" /\ ~fits
                       \/ m = "nofile" /\ job[c] = "fetching"
                       \/ m = "data" /\ job[c] = "fetching" /\ ~good
                    THEN [ps EXCEPT ![c] = POut(c, <<"no">>)] ELSE ps
    /\ UNCHANGED <<link, sSees, pSees, has, real, knows, ask, asks, sharing, toggles, drops, yes, printed>>

Step(c, from, to, msgs) ==
    /\ job[c] \in from
    /\ job' = [job EXCEPT ![c] = to]
    /\ ps' = [ps EXCEPT ![c] = POut(c, msgs)]
    /\ UNCHANGED <<link, sSees, pSees, sp, has, real, knows, ask, asks, sharing, card, toggles, drops, printed>>

PReady(c)   == Step(c, {"asked"}, "fetching", <<"want">>) /\ UNCHANGED yes
PCancel(c)  == Step(c, {"fetching"}, "none", <<"no">>) /\ UNCHANGED yes
PDecline(c) == Step(c, {"asked", "ready", "dialog"}, "none", <<"no">>) /\ UNCHANGED yes
\* "Print" opens the browser's print dialog.  Only "Yes, it printed" tells S, unless Bug = "eager".
PPrint(c)   == Step(c, {"ready"}, "dialog", IF Bug = "eager" THEN <<"ok">> ELSE <<>>) /\ UNCHANGED yes
PYes(c)     == Step(c, {"dialog"}, "none", IF Bug = "eager" THEN <<>> ELSE <<"ok">>) /\ yes' = [yes EXCEPT ![c] = @ + 1]

Operator(c) == PReady(c) \/ PCancel(c) \/ PDecline(c) \/ PPrint(c) \/ PYes(c)

----------------------------------------------------------------------------
(* The connections *)

\* S sees P leave: its request to P ends ("left before it printed"), and P's printer is forgotten.
SLeave(c) ==
    /\ sSees[c] /\ ~link[c]
    /\ sSees' = [sSees EXCEPT ![c] = FALSE]
    /\ knows' = [knows EXCEPT ![c] = FALSE]
    /\ ask' = [ask EXCEPT ![c] = IF @ = "pending" THEN "failed" ELSE @]
    /\ UNCHANGED <<link, pSees, sp, ps, has, real, asks, sharing, card, job, toggles, drops, yes, printed>>

\* P sees S leave: the card goes away, and the request on it with it.
PLeave(c) ==
    /\ pSees[c] /\ ~link[c]
    /\ pSees' = [pSees EXCEPT ![c] = FALSE]
    /\ card' = [card EXCEPT ![c] = IF @ = "live" THEN "away" ELSE @]
    /\ job' = [job EXCEPT ![c] = "none"]
    /\ UNCHANGED <<link, sSees, sp, ps, has, real, knows, ask, asks, sharing, toggles, drops, yes, printed>>

\* A connection dies, and what was on its way is lost.  Neither side knows yet.
Drop(c) ==
    /\ link[c] /\ drops < MaxDrops
    /\ drops' = drops + 1
    /\ link' = [link EXCEPT ![c] = FALSE]
    /\ sp' = [sp EXCEPT ![c] = <<>>] /\ ps' = [ps EXCEPT ![c] = <<>>]
    /\ UNCHANGED <<sSees, pSees, has, real, knows, ask, asks, sharing, card, job, toggles, yes, printed>>

\* Both sides have seen the other leave, and now see it join: S offers its file again, P announces its printer again.
Rejoin(c) ==
    /\ ~link[c] /\ ~sSees[c] /\ ~pSees[c]
    /\ link' = [link EXCEPT ![c] = TRUE]
    /\ sSees' = [sSees EXCEPT ![c] = TRUE] /\ pSees' = [pSees EXCEPT ![c] = TRUE]
    /\ sp' = [sp EXCEPT ![c] = IF has[S(c)] THEN <<"offer">> ELSE <<>>]
    /\ ps' = [ps EXCEPT ![c] = IF sharing[P(c)] THEN <<"on">> ELSE <<>>]
    /\ UNCHANGED <<has, real, knows, ask, asks, sharing, card, job, toggles, drops, yes, printed>>

Next == \/ \E s \in Senders : SRemove(s)
        \/ \E p \in Printers : PShare(p)
        \/ \E c \in Pairs : \/ SAsk(c) \/ SRecv(c) \/ SLeave(c) \/ PRecv(c) \/ Operator(c)
                            \/ PLeave(c) \/ Drop(c) \/ Rejoin(c)

\* Messages are handled, the operator answers every request, each side notices a dead connection, and it comes back.
Spec == Init /\ [][Next]_vars
        /\ \A c \in Pairs : /\ WF_vars(SRecv(c)) /\ WF_vars(PRecv(c)) /\ WF_vars(Operator(c))
                            /\ WF_vars(SLeave(c)) /\ WF_vars(PLeave(c)) /\ WF_vars(Rejoin(c))

----------------------------------------------------------------------------
(* Properties *)

Has(q, m) == \E i \in 1..Len(q) : q[i] = m

\* S is told "printed" only when the operator said that it printed.
Agreement == \A c \in Pairs : printed[c] <= yes[c]

\* P never has a request for a file that it knows was taken back or lost.
JobHasFile == \A c \in Pairs : job[c] # "none" => card[c] = "live"

\* P never has a request while its printer is not shared.
OnlyWhileShared == \A c \in Pairs : job[c] # "none" => sharing[P(c)]

\* Only a real PDF or picture gets as far as the "Print" button.
Checked == \A c \in Pairs : job[c] \in {"ready", "dialog"} => real[S(c)]

\* Every request at P is one that S still waits for, or one that S just withdrew, or the connection is dead
\* and P does not know yet.  In that last case P can still print for someone who is gone.
Wanted == \A c \in Pairs : job[c] # "none" => (ask[c] = "pending" \/ Has(sp[c], "unoffer") \/ ~link[c])

\* Every request gets an answer.
Settles == \A c \in Pairs : (ask[c] = "pending") ~> (ask[c] # "pending")

\* A file that S offers can be reached at P, also after the connection came back.
Available == \A c \in Pairs : (link[c] /\ has[S(c)]) ~> (card[c] = "live" \/ ~has[S(c)])

=============================================================================
