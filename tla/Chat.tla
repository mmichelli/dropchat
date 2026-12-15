-------------------------------- MODULE Chat --------------------------------
(***************************************************************************)
(* Chat and names in Dropchat (`src/app.js`, "join" and "chat"), in one   *)
(* direction: S writes, R reads.  The other direction is the same.        *)
(*                                                                         *)
(* `ch` is the ordered channel from S to R.  Its messages are the         *)
(* Trystero actions `msg` (here with a number, to tell them apart) and    *)
(* `hello` (the name of S).  S sends `hello` when R joins and when S      *)
(* changes its name.  R forgets S when the connection drops, and calls a  *)
(* new peer "Someone" (name 0) until its `hello` arrives.  A message      *)
(* written while nobody is there goes to nobody, and S is told so.        *)
(*                                                                         *)
(* `Bug` takes one rule out: "nohello" (no `hello` on join) or "replay"   *)
(* (S sends its last message again after a reconnect).                    *)
(***************************************************************************)
EXTENDS Naturals, Sequences

CONSTANTS MaxMsgs, MaxNames, MaxDrops, Bug

VARIABLES
    up,      \* the connection is up
    ch,      \* S to R
    sent,    \* S: messages written
    name,    \* S: its name, 1..MaxNames
    rname,   \* R: the name it shows for S; 0 is "Someone"
    log,     \* R: the messages it shows, in order
    told,    \* history: messages that S's page marked "went to nobody"
    lost,    \* history: messages that were on the way when the connection dropped
    drops

vars == <<up, ch, sent, name, rname, log, told, lost, drops>>

Msg(n) == [k |-> "msg", v |-> n]
Hello(n) == [k |-> "hello", v |-> n]
InLog(n) == \E i \in 1..Len(log) : log[i] = n
OnWay(k) == \E i \in 1..Len(ch) : ch[i].k = k

Init ==
    /\ up = TRUE /\ ch = <<Hello(1)>>
    /\ sent = 0 /\ name = 1 /\ rname = 0 /\ log = <<>>
    /\ told = {} /\ lost = {} /\ drops = 0

\* "Send": the page always shows the message to S; it goes out only if someone is there.
Say ==
    /\ sent < MaxMsgs
    /\ sent' = sent + 1
    /\ ch' = IF up THEN Append(ch, Msg(sent + 1)) ELSE ch
    /\ told' = IF up THEN told ELSE told \cup {sent + 1}
    /\ UNCHANGED <<up, name, rname, log, lost, drops>>

Rename ==
    /\ name < MaxNames
    /\ name' = name + 1
    /\ ch' = IF up THEN Append(ch, Hello(name + 1)) ELSE ch
    /\ UNCHANGED <<up, sent, rname, log, told, lost, drops>>

Recv ==
    /\ ch # <<>>
    /\ LET m == Head(ch)
       IN  /\ ch' = Tail(ch)
           /\ rname' = IF m.k = "hello" THEN m.v ELSE rname
           /\ log' = IF m.k = "msg" THEN Append(log, m.v) ELSE log
    /\ UNCHANGED <<up, sent, name, told, lost, drops>>

Drop ==
    /\ up /\ drops < MaxDrops
    /\ drops' = drops + 1
    /\ up' = FALSE
    /\ lost' = lost \cup {ch[i].v : i \in {j \in 1..Len(ch) : ch[j].k = "msg"}}
    /\ ch' = <<>>
    /\ UNCHANGED <<sent, name, rname, log, told>>

\* R sees a new peer, "Someone", and S greets it.
Rejoin ==
    /\ ~up
    /\ up' = TRUE
    /\ rname' = 0
    /\ ch' = (IF Bug = "nohello" THEN <<>> ELSE <<Hello(name)>>)
             \o (IF Bug = "replay" /\ sent > 0 THEN <<Msg(sent)>> ELSE <<>>)
    /\ UNCHANGED <<sent, name, log, told, lost, drops>>

Next == Say \/ Rename \/ Recv \/ Drop \/ Rejoin

Spec == Init /\ [][Next]_vars /\ WF_vars(Recv) /\ WF_vars(Rejoin)

----------------------------------------------------------------------------

\* R shows the messages in the order S wrote them, each at most once.
InOrder == \A i, j \in 1..Len(log) : i < j => log[i] < log[j]

\* R shows nothing that S did not write, and nothing that S was told went to nobody.
NoInvention == \A i \in 1..Len(log) : log[i] \in 1..sent /\ log[i] \notin told

\* Once the greetings have arrived, R shows the name that S has.
NameRight == (up /\ ~OnWay("hello")) => rname = name

\* A message arrives, unless S was told it went to nobody or the connection dropped under it.
Arrives == \A n \in 1..MaxMsgs : (sent >= n) ~> (InLog(n) \/ n \in told \/ n \in lost)

=============================================================================
