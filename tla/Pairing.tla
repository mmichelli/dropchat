------------------------------ MODULE Pairing ------------------------------
(***************************************************************************)
(* The code that stands in for the room link (`src/app.js`, `codeRoom`).  *)
(* Someone in a room asks for a code.  While it lives their page waits in *)
(* a meeting place derived from the code; a page that enters the code     *)
(* turns up there and is handed the room's secret.                        *)
(*                                                                         *)
(* The code is short, so two rules keep it safe: it is handed out once,   *)
(* and never after it has ended (five minutes, or leaving the room).      *)
(* A page that turned up before the end may still be seen by the host     *)
(* afterwards: the library reports arrivals late.                         *)
(*                                                                         *)
(* `Bug` takes one rule out: "reuse" (everyone who turns up is handed the *)
(* secret) or "late" (arrivals are still served after the code ended).    *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets
CONSTANTS Joiners, Bug
VARIABLES code,    \* "none", "live", "ended"
          seen,    \* joiners whose arrival the host has yet to handle
          tried,   \* joiners that have entered the code
          got,     \* joiners that hold the room's secret
          after    \* joiners handed the secret after the code ended
vars == <<code, seen, tried, got, after>>

Init == code = "none" /\ seen = {} /\ tried = {} /\ got = {} /\ after = {}

Get == code = "none" /\ code' = "live" /\ UNCHANGED <<seen, tried, got, after>>

\* A joiner enters the code.  It meets the host only while the host waits there.
Enter(j) ==
    /\ j \notin tried
    /\ tried' = tried \cup {j}
    /\ seen' = IF code = "live" THEN seen \cup {j} ELSE seen
    /\ UNCHANGED <<code, got, after>>

\* The host handles an arrival.
Serve(j) ==
    /\ j \in seen
    /\ seen' = seen \ {j}
    /\ LET give == /\ (Bug = "reuse" \/ got = {})
                   /\ (Bug = "late" \/ code = "live")
       IN /\ got' = IF give THEN got \cup {j} ELSE got
          /\ after' = IF give /\ code # "live" THEN after \cup {j} ELSE after
          \* Handed out: the code ends.
          /\ code' = IF give /\ Bug # "reuse" THEN "ended" ELSE code
    /\ UNCHANGED tried

End == code = "live" /\ code' = "ended" /\ UNCHANGED <<seen, tried, got, after>>

Next == Get \/ End \/ \E j \in Joiners : Enter(j) \/ Serve(j)
Spec == Init /\ [][Next]_vars /\ WF_vars(\E j \in Joiners : Serve(j))

Once == Cardinality(got) <= 1
NotAfter == after = {}
\* Whoever is handed the secret entered the code while it lived.
NoInvention == got \subseteq tried
\* A lone joiner who enters a live code gets in.
Works == (Cardinality(Joiners) = 1) => [](\A j \in Joiners : (j \in seen /\ code = "live") ~> (j \in got \/ code = "ended"))
=============================================================================
