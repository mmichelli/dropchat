-------------------------------- MODULE Chat --------------------------------
(***************************************************************************)
(* Chat, names, receipts and the typing notice in Dropchat (`src/app.js`, *)
(* "join", "chat receipts" and "chat").  S writes; every member of        *)
(* `Readers` reads.  Each person in a room is S to all the others, so     *)
(* this covers a room of any size up to `Readers` plus one.               *)
(*                                                                         *)
(* S has one ordered channel to each reader (`ch`) and one back (`back`). *)
(* On `ch` go the Trystero actions `msg` (a numbered chat message),       *)
(* `hello` (the name of S) and `typing`; on `back` goes `ack` (the        *)
(* number of a message the reader has shown).                             *)
(*                                                                         *)
(* The connection is as Trystero gives it.  Each side finds out by        *)
(* itself that the other is gone, and sees it join again, with the same   *)
(* id, only after it saw it leave.  Sending tells S nothing about         *)
(* arrival: what is on its way when a connection dies, or is sent before  *)
(* S has seen the reader leave, never arrives.  A long message (`big`)    *)
(* goes in chunks, and a small one sent before it is through can arrive   *)
(* first.                                                                  *)
(*                                                                         *)
(* So: S keeps every message in the reader's `outbox` until the reader's  *)
(* `ack` comes.  Messages go out through one queue, one at a time (a      *)
(* `hello` or `typing` does not wait).  A queued send is for the readers  *)
(* as S saw them when it was queued; if one has left and come back since  *)
(* (`ep`, the count of its joins, has moved on) it is skipped, because    *)
(* on every join S queues the whole outbox again, oldest first.  A reader *)
(* shows a number once and acknowledges it every time.  A reader that     *)
(* drops may be gone for good (`gone`); S then shows, under each message  *)
(* still in that outbox, that it may not have arrived.                    *)
(*                                                                         *)
(* A reader forgets S when it sees S leave: the name (a peer that joins   *)
(* is "Someone", name 0, until its `hello` arrives) and the typing        *)
(* notice.  A message written while S sees nobody is held (`held`) and    *)
(* goes to the first reader that joins.                                    *)
(*                                                                         *)
(* `Bug` takes one rule out: "nohello" (no `hello` on join), "rush" (S    *)
(* does not wait for a long message to go out), "stale" (a queued send    *)
(* is not skipped for a reader that has rejoined), "nodedupe" (a reader   *)
(* shows a number every time it comes), "noresend" (the outbox is not     *)
(* sent again on join), "linger" (the typing notice stays when S leaves)  *)
(* or "nohold" (a message written while S sees nobody is dropped).        *)
(***************************************************************************)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS Readers, MaxMsgs, MaxNames, MaxDrops, MaxTypes, Bug

VARIABLES
    link,    \* [r] the connection to r is alive
    sSees,   \* [r] S: r is in the room
    rSees,   \* [r] r: S is in the room
    gone,    \* [r] r has closed the page and will not be back
    ep,      \* [r] S: how many times r has joined
    ch,      \* [r] S to r
    back,    \* [r] r to S: receipts
    queue,   \* S: sends waiting their turn
    sent,    \* S: messages written
    big,     \* [n] message n is a long one
    to,      \* [n] the readers S saw when it wrote n
    outbox,  \* [r] S: messages r has not confirmed
    held,    \* S: messages written while it saw nobody
    name,    \* S: its name, 1..MaxNames
    rname,   \* [r] the name r shows for S; 0 is "Someone"
    log,     \* [r] the messages r shows, in order
    typing,  \* [r] r shows "S is typing"
    types,
    drops

vars == <<link, sSees, rSees, gone, ep, ch, back, queue, sent, big, to, outbox, held,
          name, rname, log, typing, types, drops>>

Msg(n) == [k |-> "msg", v |-> n, big |-> big[n]]
Small(k, v) == [k |-> k, v |-> v, big |-> FALSE]
InLog(r, n) == \E i \in 1..Len(log[r]) : log[r][i] = n
OnWay(r, k) == \E i \in 1..Len(ch[r]) : ch[r][i].k = k
Without(q, j) == SubSeq(q, 1, j - 1) \o SubSeq(q, j + 1, Len(q))
\* A small message that does not wait for the queue, to every reader S sees.
Tell(m) == [r \in Readers |-> IF sSees[r] /\ link[r] THEN Append(ch[r], m) ELSE ch[r]]
\* The numbers in a set, lowest first.
RECURSIVE Sorted(_)
Sorted(set) == IF set = {} THEN <<>>
               ELSE LET n == CHOOSE x \in set : \A y \in set : x <= y
                    IN  <<n>> \o Sorted(set \ {n})
Job(n, rs) == [n |-> n, at |-> [r \in Readers |-> IF r \in rs THEN ep[r] ELSE 0]]

Init ==
    /\ link = [r \in Readers |-> TRUE] /\ sSees = link /\ rSees = link
    /\ gone = [r \in Readers |-> FALSE] /\ ep = [r \in Readers |-> 1]
    /\ ch = [r \in Readers |-> <<Small("hello", 1)>>] /\ back = [r \in Readers |-> <<>>]
    /\ queue = <<>> /\ sent = 0
    /\ big = [n \in 1..MaxMsgs |-> FALSE] /\ to = [n \in 1..MaxMsgs |-> {}]
    /\ outbox = [r \in Readers |-> {}] /\ held = {}
    /\ name = 1 /\ rname = [r \in Readers |-> 0] /\ log = [r \in Readers |-> <<>>]
    /\ typing = [r \in Readers |-> FALSE] /\ types = 0 /\ drops = 0

\* "Send": the page shows the message to S, and queues it for the readers S sees.
Say ==
    /\ sent < MaxMsgs
    /\ LET n == sent + 1
           rs == {r \in Readers : sSees[r]}
       IN  /\ sent' = n
           /\ \E b \in BOOLEAN : big' = [big EXCEPT ![n] = b]
           /\ to' = [to EXCEPT ![n] = rs]
           /\ outbox' = [r \in Readers |-> IF r \in rs THEN outbox[r] \cup {n} ELSE outbox[r]]
           /\ queue' = IF rs = {} THEN queue ELSE Append(queue, Job(n, rs))
           /\ held' = IF rs = {} THEN held \cup {n} ELSE held
    /\ UNCHANGED <<link, sSees, rSees, gone, ep, ch, back, name, rname, log, typing, types, drops>>

\* The queue's turn: the message goes to the readers it was queued for, if they are still the same and still waiting.
Pump ==
    /\ queue # <<>>
    /\ LET j == Head(queue)
           ok(r) == /\ j.at[r] # 0 /\ sSees[r] /\ j.n \in outbox[r]
                    /\ Bug = "stale" \/ j.at[r] = ep[r]
       IN  ch' = [r \in Readers |-> IF ok(r) /\ link[r] THEN Append(ch[r], Msg(j.n)) ELSE ch[r]]
    /\ queue' = Tail(queue)
    /\ UNCHANGED <<link, sSees, rSees, gone, ep, back, sent, big, to, outbox, name, rname, log, typing, types, drops, held>>

Rename ==
    /\ name < MaxNames
    /\ name' = name + 1
    /\ ch' = Tell(Small("hello", name + 1))
    /\ UNCHANGED <<link, sSees, rSees, gone, ep, back, queue, sent, big, to, outbox, rname, log, typing, types, drops, held>>

Type ==
    /\ types < MaxTypes
    /\ types' = types + 1
    /\ ch' = Tell(Small("typing", 0))
    /\ UNCHANGED <<link, sSees, rSees, gone, ep, back, queue, sent, big, to, outbox, name, rname, log, typing, drops, held>>

\* r handles message j.  A small message that did not wait for the queue may pass long ones;
\* with Bug = "rush" a small chat message may too.
RecvAt(r, j) ==
    LET m == ch[r][j]
        new == ~InLog(r, m.v) \/ Bug = "nodedupe"
    IN  /\ j = 1 \/ (/\ ~m.big
                     /\ m.k # "msg" \/ Bug = "rush"
                     /\ \A k \in 1..(j - 1) : ch[r][k].big)
        /\ ch' = [ch EXCEPT ![r] = Without(@, j)]
        /\ rname' = IF m.k = "hello" THEN [rname EXCEPT ![r] = m.v] ELSE rname
        /\ log' = IF m.k = "msg" /\ new THEN [log EXCEPT ![r] = Append(@, m.v)] ELSE log
        /\ back' = IF m.k = "msg" THEN [back EXCEPT ![r] = Append(@, m.v)] ELSE back
        /\ typing' = [typing EXCEPT ![r] = (m.k = "typing") \/ (m.k = "hello" /\ @)]
        /\ UNCHANGED <<link, sSees, rSees, gone, ep, queue, sent, big, to, outbox, name, types, drops, held>>

Recv(r) == \E j \in 1..Len(ch[r]) : RecvAt(r, j)

\* The notice goes away by itself after a few seconds.
Quiet(r) ==
    /\ typing[r]
    /\ typing' = [typing EXCEPT ![r] = FALSE]
    /\ UNCHANGED <<link, sSees, rSees, gone, ep, ch, back, queue, sent, big, to, outbox, name, rname, log, types, drops, held>>

\* S gets a receipt.
SAck(r) ==
    /\ back[r] # <<>>
    /\ outbox' = [outbox EXCEPT ![r] = @ \ {Head(back[r])}]
    /\ back' = [back EXCEPT ![r] = Tail(@)]
    /\ UNCHANGED <<link, sSees, rSees, gone, ep, ch, queue, sent, big, to, name, rname, log, typing, types, drops, held>>

SLeave(r) ==
    /\ sSees[r] /\ ~link[r]
    /\ sSees' = [sSees EXCEPT ![r] = FALSE]
    /\ UNCHANGED <<link, rSees, gone, ep, ch, back, queue, sent, big, to, outbox, name, rname, log, typing, types, drops, held>>

RLeave(r) ==
    /\ rSees[r] /\ ~link[r]
    /\ rSees' = [rSees EXCEPT ![r] = FALSE]
    /\ typing' = IF Bug = "linger" THEN typing ELSE [typing EXCEPT ![r] = FALSE]
    /\ UNCHANGED <<link, sSees, gone, ep, ch, back, queue, sent, big, to, outbox, name, rname, log, types, drops, held>>

Drop(r) ==
    /\ link[r] /\ drops < MaxDrops
    /\ drops' = drops + 1
    /\ link' = [link EXCEPT ![r] = FALSE]
    /\ ch' = [ch EXCEPT ![r] = <<>>] /\ back' = [back EXCEPT ![r] = <<>>]
    /\ UNCHANGED <<sSees, rSees, gone, ep, queue, sent, big, to, outbox, name, rname, log, typing, types, held>>

\* r closed the page.
Quit(r) ==
    /\ ~link[r] /\ ~gone[r]
    /\ gone' = [gone EXCEPT ![r] = TRUE]
    /\ UNCHANGED <<link, sSees, rSees, ep, ch, back, queue, sent, big, to, outbox, name, rname, log, typing, types, drops, held>>

\* r is back: it sees a new peer, "Someone"; S greets it and queues its outbox again.
Rejoin(r) ==
    /\ ~link[r] /\ ~sSees[r] /\ ~rSees[r] /\ ~gone[r]
    /\ link' = [link EXCEPT ![r] = TRUE]
    /\ sSees' = [sSees EXCEPT ![r] = TRUE] /\ rSees' = [rSees EXCEPT ![r] = TRUE]
    /\ ep' = [ep EXCEPT ![r] = @ + 1]
    /\ rname' = [rname EXCEPT ![r] = 0]
    /\ ch' = [ch EXCEPT ![r] = IF Bug = "nohello" THEN <<>> ELSE <<Small("hello", name)>>]
    \* What was held is now for r, and goes out with the rest of r's outbox.
    /\ LET mine == IF Bug = "nohold" THEN {} ELSE held
           again == IF Bug = "noresend" THEN <<>> ELSE Sorted(outbox[r] \cup mine)
       IN  /\ queue' = queue \o [i \in 1..Len(again) |->
                        [n |-> again[i], at |-> [x \in Readers |-> IF x = r THEN ep[r] + 1 ELSE 0]]]
           /\ outbox' = [outbox EXCEPT ![r] = @ \cup mine]
           /\ to' = [n \in 1..MaxMsgs |-> IF n \in mine THEN {r} ELSE to[n]]
    /\ held' = {}
    /\ UNCHANGED <<gone, back, sent, big, name, log, typing, types, drops>>

Next == \/ Say \/ Pump \/ Rename \/ Type
        \/ \E r \in Readers : \/ Recv(r) \/ Quiet(r) \/ SAck(r) \/ SLeave(r) \/ RLeave(r)
                              \/ Drop(r) \/ Quit(r) \/ Rejoin(r)

Spec == Init /\ [][Next]_vars /\ WF_vars(Pump)
        /\ \A r \in Readers : /\ WF_vars(Recv(r)) /\ WF_vars(SAck(r)) /\ WF_vars(SLeave(r))
                              /\ WF_vars(RLeave(r)) /\ WF_vars(Rejoin(r))

----------------------------------------------------------------------------

\* A reader shows the messages in the order S wrote them, each at most once.
InOrder == \A r \in Readers : \A i, j \in 1..Len(log[r]) : i < j => log[r][i] < log[r][j]

\* A reader shows nothing that S did not write for it.
NoInvention == \A r \in Readers : \A i \in 1..Len(log[r]) : log[r][i] \in 1..sent /\ r \in to[log[r][i]]

\* What S takes as delivered is on the reader's screen.
Receipt == \A r \in Readers : \A n \in 1..sent : (r \in to[n] /\ n \notin outbox[r]) => InLog(r, n)

\* Once both see each other and the greetings have arrived, the reader shows the name that S has.
NameRight == \A r \in Readers : (link[r] /\ sSees[r] /\ rSees[r] /\ ~OnWay(r, "hello")) => rname[r] = name

\* "S is typing" is shown only while the reader sees S.
TypingSeen == \A r \in Readers : typing[r] => rSees[r]

\* A message reaches every reader S wrote it for, unless that reader has gone for good.
Arrives == \A r \in Readers : \A n \in 1..MaxMsgs :
    (sent >= n /\ r \in to[n]) ~> (InLog(r, n) \/ gone[r])

\* And S finds out: the receipt comes, or S sees that the reader left with the message unconfirmed.
Known == \A r \in Readers : \A n \in 1..MaxMsgs :
    (sent >= n /\ r \in to[n]) ~> (n \notin outbox[r] \/ (gone[r] /\ ~sSees[r]))

\* A message written while S saw nobody is handed to someone when someone comes, unless all have gone for good.
HeldGoes == \A n \in 1..MaxMsgs :
    (n \in held) ~> ((n \notin held /\ to[n] # {}) \/ \A r \in Readers : gone[r])

=============================================================================
