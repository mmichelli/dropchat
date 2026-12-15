-------------------------------- MODULE Chat --------------------------------
(***************************************************************************)
(* Chat and names in Dropchat (`src/app.js`, "join" and "chat"), in one   *)
(* direction: S writes, R reads.  The other direction is the same.        *)
(*                                                                         *)
(* `ch` is the ordered channel from S to R.  Its messages are the         *)
(* Trystero actions `msg` (here with a number, to tell them apart) and    *)
(* `hello` (the name of S).  S sends `hello` when R joins and when S      *)
(* changes its name.  R forgets S when it sees S leave, and calls a peer  *)
(* that joins "Someone" (name 0) until its `hello` arrives.  A message    *)
(* written while S sees nobody goes to nobody, and S is told so.          *)
(*                                                                         *)
(* The connection is as Trystero gives it.  A long message (over about    *)
(* 16 kB, `big`) goes in chunks, and a small message sent before it is    *)
(* through can arrive first.  So S sends each chat message only when the  *)
(* one before has gone out; a `hello` does not wait, and may pass a long  *)
(* message.  Sending tells S nothing about arrival: a message that is on  *)
(* its way when the connection dies, or that S sends before it has seen   *)
(* R leave, is lost, and S is not told (`lost`).  Each side finds out by  *)
(* itself that the other is gone, and sees it join again, with the same   *)
(* id, only after it saw it leave.                                         *)
(*                                                                         *)
(* `Bug` takes one rule out: "nohello" (no `hello` on join), "replay" (S  *)
(* sends its last message again after a reconnect) or "rush" (S does not  *)
(* wait for a long message to go out before it sends the next).           *)
(***************************************************************************)
EXTENDS Naturals, Sequences

CONSTANTS MaxMsgs, MaxNames, MaxDrops, Bug

VARIABLES
    link,    \* the connection is alive
    sSees,   \* S: R is in the room
    rSees,   \* R: S is in the room
    ch,      \* S to R
    sent,    \* S: messages written
    name,    \* S: its name, 1..MaxNames
    rname,   \* R: the name it shows for S; 0 is "Someone"
    log,     \* R: the messages it shows, in order
    told,    \* history: messages that S's page marked "went to nobody"
    lost,    \* history: messages that went out and can never arrive
    drops

vars == <<link, sSees, rSees, ch, sent, name, rname, log, told, lost, drops>>

Msg(n, big) == [k |-> "msg", v |-> n, big |-> big]
Hello(n) == [k |-> "hello", v |-> n, big |-> FALSE]
InLog(n) == \E i \in 1..Len(log) : log[i] = n
OnWay(k) == \E i \in 1..Len(ch) : ch[i].k = k
Without(q, j) == SubSeq(q, 1, j - 1) \o SubSeq(q, j + 1, Len(q))
Out(msgs) == IF sSees /\ link THEN ch \o msgs ELSE ch

Init ==
    /\ link = TRUE /\ sSees = TRUE /\ rSees = TRUE /\ ch = <<Hello(1)>>
    /\ sent = 0 /\ name = 1 /\ rname = 0 /\ log = <<>>
    /\ told = {} /\ lost = {} /\ drops = 0

\* "Send": the page always shows the message to S; it goes out only if S sees someone.
Say ==
    /\ sent < MaxMsgs
    /\ sent' = sent + 1
    /\ \E big \in BOOLEAN : ch' = Out(<<Msg(sent + 1, big)>>)
    /\ told' = IF sSees THEN told ELSE told \cup {sent + 1}
    /\ lost' = IF sSees /\ ~link THEN lost \cup {sent + 1} ELSE lost
    /\ UNCHANGED <<link, sSees, rSees, name, rname, log, drops>>

Rename ==
    /\ name < MaxNames
    /\ name' = name + 1
    /\ ch' = Out(<<Hello(name + 1)>>)
    /\ UNCHANGED <<link, sSees, rSees, sent, rname, log, told, lost, drops>>

\* R handles message j.  A `hello` may pass long messages; with Bug = "rush" a small chat message may too.
RecvAt(j) ==
    /\ LET m == ch[j]
       IN  /\ j = 1 \/ (/\ ~m.big
                        /\ m.k = "hello" \/ Bug = "rush"
                        /\ \A k \in 1..(j - 1) : ch[k].big)
           /\ ch' = Without(ch, j)
           /\ rname' = IF m.k = "hello" THEN m.v ELSE rname
           /\ log' = IF m.k = "msg" THEN Append(log, m.v) ELSE log
    /\ UNCHANGED <<link, sSees, rSees, sent, name, told, lost, drops>>

Recv == \E j \in 1..Len(ch) : RecvAt(j)

SLeave ==
    /\ sSees /\ ~link
    /\ sSees' = FALSE
    /\ UNCHANGED <<link, rSees, ch, sent, name, rname, log, told, lost, drops>>

RLeave ==
    /\ rSees /\ ~link
    /\ rSees' = FALSE
    /\ UNCHANGED <<link, sSees, ch, sent, name, rname, log, told, lost, drops>>

Drop ==
    /\ link /\ drops < MaxDrops
    /\ drops' = drops + 1
    /\ link' = FALSE
    /\ lost' = lost \cup {ch[i].v : i \in {j \in 1..Len(ch) : ch[j].k = "msg"}}
    /\ ch' = <<>>
    /\ UNCHANGED <<sSees, rSees, sent, name, rname, log, told>>

\* R sees a new peer, "Someone", and S greets it.
Rejoin ==
    /\ ~link /\ ~sSees /\ ~rSees
    /\ link' = TRUE /\ sSees' = TRUE /\ rSees' = TRUE
    /\ rname' = 0
    /\ ch' = (IF Bug = "nohello" THEN <<>> ELSE <<Hello(name)>>)
             \o (IF Bug = "replay" /\ sent > 0 THEN <<Msg(sent, FALSE)>> ELSE <<>>)
    /\ UNCHANGED <<sent, name, log, told, lost, drops>>

Next == Say \/ Rename \/ Recv \/ SLeave \/ RLeave \/ Drop \/ Rejoin

Spec == Init /\ [][Next]_vars
        /\ WF_vars(Recv) /\ WF_vars(SLeave) /\ WF_vars(RLeave) /\ WF_vars(Rejoin)

----------------------------------------------------------------------------

\* R shows the messages in the order S wrote them, each at most once.
InOrder == \A i, j \in 1..Len(log) : i < j => log[i] < log[j]

\* R shows nothing that S did not write, and nothing that S was told went to nobody.
NoInvention == \A i \in 1..Len(log) : log[i] \in 1..sent /\ log[i] \notin told

\* Once both see each other and the greetings have arrived, R shows the name that S has.
NameRight == (link /\ sSees /\ rSees /\ ~OnWay("hello")) => rname = name

\* A message arrives, unless S was told it went to nobody, or it is one of the lost ones.
\* Dropchat has no receipts: S is not told which messages were lost.
Arrives == \A n \in 1..MaxMsgs : (sent >= n) ~> (InLog(n) \/ n \in told \/ n \in lost)

=============================================================================
