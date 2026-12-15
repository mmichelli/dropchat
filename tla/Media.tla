------------------------------- MODULE Media -------------------------------
(***************************************************************************)
(* Calls and screen sharing in Dropchat (`src/app.js`, "calls and screen  *)
(* sharing"): one person S who starts and stops a stream, and the people  *)
(* in `Viewers` who see it as a picture (a "tile").  A call and a screen  *)
(* share are two streams that each follow this model by themselves.       *)
(*                                                                         *)
(* The connection is as Trystero 0.27 gives it (read from its source).    *)
(* S has an ordered channel `ch` to each viewer.  On it go the app's      *)
(* `media` message "off" and, separately, the description of what S is    *)
(* sending now ("sdp").  A viewer gets a stream when it handles a         *)
(* description that holds it.  The library tells a viewer nothing when a  *)
(* stream is removed; the tile goes when "off" comes.                     *)
(*                                                                         *)
(* A description is made some time after the stream was added (`Make`),   *)
(* and sent some time after it was made (`Send`); one at a time.  So when *)
(* S stops soon after it started, "off" can go out first and a            *)
(* description that still holds the stream after it.                      *)
(*                                                                         *)
(* Therefore every start has a number, `gens`, sent with the stream and   *)
(* with "off".  A viewer remembers the highest number that stopped and    *)
(* ignores a stream with that number or a lower one.  The library does    *)
(* not send streams to someone who joins: S adds its stream again for     *)
(* every viewer that joins or comes back.                                 *)
(*                                                                         *)
(* `Bug` takes one rule out: "untagged" (no numbers: any stream is shown, *)
(* any "off" removes the tile) or "norejoin" (S does not add its stream   *)
(* for a viewer that comes back).                                         *)
(***************************************************************************)
EXTENDS Naturals, Sequences

CONSTANTS Viewers, MaxStarts, MaxDrops, Bug

VARIABLES
    link,    \* [v] the connection is alive
    sSees,   \* [v] S: v is in the room
    vSees,   \* [v] v: S is in the room
    ch,      \* [v] S to v
    cur,     \* S: the number of the stream it sends now, or 0
    gens,    \* S: starts so far
    need,    \* [v] S: what v gets has changed since the last description was made
    made,    \* [v] S: the description that is made and not yet sent: None, or the stream it holds (0: none)
    rem,     \* [v] v: the stream in the last description it handled
    tile,    \* [v] v: the stream it shows, or 0
    stopped, \* [v] v: the highest number it was told has stopped
    drops

vars == <<link, sSees, vSees, ch, cur, gens, need, made, rem, tile, stopped, drops>>

None == MaxStarts + 1
All(x) == [v \in Viewers |-> x]
Max(a, b) == IF a > b THEN a ELSE b
M(k, g) == [k |-> k, g |-> g]
Out(v, m) == IF sSees[v] /\ link[v] THEN Append(ch[v], m) ELSE ch[v]

Init ==
    /\ link = All(TRUE) /\ sSees = All(TRUE) /\ vSees = All(TRUE) /\ ch = All(<<>>)
    /\ cur = 0 /\ gens = 0 /\ need = All(FALSE) /\ made = All(None)
    /\ rem = All(0) /\ tile = All(0) /\ stopped = All(0) /\ drops = 0

\* "Video call" or "Show my screen": the stream is added for everyone S sees.
Start ==
    /\ cur = 0 /\ gens < MaxStarts
    /\ gens' = gens + 1 /\ cur' = gens + 1
    /\ need' = [v \in Viewers |-> need[v] \/ sSees[v]]
    /\ UNCHANGED <<link, sSees, vSees, ch, made, rem, tile, stopped, drops>>

\* "Hang up": the stream is removed, and everyone is told which one stopped.
Stop ==
    /\ cur # 0
    /\ cur' = 0
    /\ need' = [v \in Viewers |-> need[v] \/ sSees[v]]
    /\ ch' = [v \in Viewers |-> Out(v, M("off", cur))]
    /\ UNCHANGED <<link, sSees, vSees, gens, made, rem, tile, stopped, drops>>

\* The browser makes a description of what S sends to v at this moment...
Make(v) ==
    /\ need[v] /\ made[v] = None /\ sSees[v]
    /\ made' = [made EXCEPT ![v] = cur]
    /\ need' = [need EXCEPT ![v] = FALSE]
    /\ UNCHANGED <<link, sSees, vSees, ch, cur, gens, rem, tile, stopped, drops>>

\* ...and a little later it goes out.
Send(v) ==
    /\ made[v] # None
    /\ ch' = [ch EXCEPT ![v] = Out(v, M("sdp", made[v]))]
    /\ made' = [made EXCEPT ![v] = None]
    /\ UNCHANGED <<link, sSees, vSees, cur, gens, need, rem, tile, stopped, drops>>

VRecv(v) ==
    /\ ch[v] # <<>>
    /\ LET m == Head(ch[v])
           g == m.g
           \* A description with a stream that v does not have yet: the stream arrives.
           arrives == m.k = "sdp" /\ g # 0 /\ g # rem[v]
           shows == arrives /\ (Bug = "untagged" \/ (g > stopped[v] /\ g >= tile[v]))
           hides == m.k = "off" /\ (Bug = "untagged" \/ tile[v] <= g)
       IN  /\ ch' = [ch EXCEPT ![v] = Tail(@)]
           /\ rem' = IF m.k = "sdp" THEN [rem EXCEPT ![v] = g] ELSE rem
           /\ tile' = [tile EXCEPT ![v] = IF shows THEN g ELSE IF hides THEN 0 ELSE @]
           /\ stopped' = IF m.k = "off" THEN [stopped EXCEPT ![v] = Max(@, g)] ELSE stopped
    /\ UNCHANGED <<link, sSees, vSees, cur, gens, need, made, drops>>

\* S sees v leave: the connection it described is gone.
SLeave(v) ==
    /\ sSees[v] /\ ~link[v]
    /\ sSees' = [sSees EXCEPT ![v] = FALSE]
    /\ need' = [need EXCEPT ![v] = FALSE] /\ made' = [made EXCEPT ![v] = None]
    /\ UNCHANGED <<link, vSees, ch, cur, gens, rem, tile, stopped, drops>>

\* v sees S leave: its tiles go.
VLeave(v) ==
    /\ vSees[v] /\ ~link[v]
    /\ vSees' = [vSees EXCEPT ![v] = FALSE]
    /\ tile' = [tile EXCEPT ![v] = 0] /\ rem' = [rem EXCEPT ![v] = 0]
    /\ UNCHANGED <<link, sSees, ch, cur, gens, need, made, stopped, drops>>

Drop(v) ==
    /\ link[v] /\ drops < MaxDrops
    /\ drops' = drops + 1
    /\ link' = [link EXCEPT ![v] = FALSE]
    /\ ch' = [ch EXCEPT ![v] = <<>>]
    /\ UNCHANGED <<sSees, vSees, cur, gens, need, made, rem, tile, stopped>>

\* v is back, on a new connection: S adds the stream it is sending.
Rejoin(v) ==
    /\ ~link[v] /\ ~sSees[v] /\ ~vSees[v]
    /\ link' = [link EXCEPT ![v] = TRUE]
    /\ sSees' = [sSees EXCEPT ![v] = TRUE] /\ vSees' = [vSees EXCEPT ![v] = TRUE]
    /\ need' = [need EXCEPT ![v] = cur # 0 /\ Bug # "norejoin"]
    /\ UNCHANGED <<ch, cur, gens, made, rem, tile, stopped, drops>>

Next == \/ Start \/ Stop
        \/ \E v \in Viewers : \/ Make(v) \/ Send(v) \/ VRecv(v) \/ SLeave(v) \/ VLeave(v)
                              \/ Drop(v) \/ Rejoin(v)

Spec == Init /\ [][Next]_vars
        /\ \A v \in Viewers : /\ WF_vars(Make(v)) /\ WF_vars(Send(v)) /\ WF_vars(VRecv(v))
                              /\ WF_vars(SLeave(v)) /\ WF_vars(VLeave(v)) /\ WF_vars(Rejoin(v))

----------------------------------------------------------------------------

\* A viewer never shows a stream that it has been told has stopped.
NoGhost == \A v \in Viewers : tile[v] # 0 => tile[v] > stopped[v]

\* A viewer never shows something S did not start.
NoInvention == \A v \in Viewers : tile[v] <= gens

\* When S has stopped, the picture goes, and stays gone.
Goes == \A v \in Viewers : <>[](cur = 0) => <>[](tile[v] = 0)

\* While S keeps sending, every viewer gets to see it, also one who dropped out and came back.
Shows == \A v \in Viewers : \A g \in 1..MaxStarts : <>[](cur = g) => <>[](tile[v] = g)

=============================================================================
