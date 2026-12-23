# What we measured

Written by `./bench.sh`. Do not edit it: run that again. Each column is one run, and the JSON behind it is in [runs](runs).

| Run | When it ended (UTC) | Processor | CPUs | Kernel | Inside | virtax |
| --- | --- | --- | --- | --- | --- | --- |
| 2026-12-23 | 2026-12-23T22:12:57Z | Intel(R) Xeon(R) CPU @ 2.80GHz | 4 | 7.0.0-1022-gcp | google | 0.1.19 |

## 00-histories

Again: part of `./bench.sh`

| Number | 2026-12-23 | Difference |
| --- | --- | --- |
| histories | 100000 |  |
| crashes | 518163 |  |
| effects_delivered | 143459 |  |
| planted_faults_noticed | 12 |  |

## 01-platform

Again: `killtests/01-platform.sh`

| Number | 2026-12-23 | Difference |
| --- | --- | --- |
| cold_boot_ms | 1617 |  |
| capture_ready_ms | 1028 |  |
| fork_usable_ms | 290 |  |

## 02-session

Again: `killtests/02-session.sh`

| Number | 2026-12-23 | Difference |
| --- | --- | --- |
| undo_to_readable_session_ms.median | 322 |  |

## 03-outbox

Again: `killtests/03-outbox.sh`

| Number | 2026-12-23 | Difference |
| --- | --- | --- |
| rounds | 12 |  |
| gateway_kills | 3 |  |
| undo_kills | 6 |  |
| steps_committed | 1239 |  |
| effects_discarded | 4470 |  |
| checkpoint_ms.median | 233 |  |
| checkpoint_ms.slowest | 1103 |  |
| checkpoint_ms.runs | 12 |  |
| undo_to_running_ms.median | 416 |  |
| undo_to_running_ms.slowest | 422 |  |
| undo_to_running_ms.runs | 6 |  |
| held_answer_ms.median | 7.071 |  |
| held_answer_ms.p99 | 17.463 |  |
| held_answer_ms.runs | 1239 |  |

## 04-three-copies

Again: `killtests/04-three-copies.sh`

| Number | 2026-12-23 | Difference |
| --- | --- | --- |
| three_copies_running_ms | 1740 |  |
| payments_before_the_kill | 10 |  |
| asked_again_after_it | 1 |  |
| payments | 37 |  |

## 05-normal-programs

Again: `killtests/05-normal-programs.sh`

| Number | 2026-12-23 | Difference |
| --- | --- | --- |
| rounds | 12 |  |
| steps_committed | 915 |  |
| effects_discarded | 5408 |  |
| calls_broken_by_undos | 12 |  |
| checkpoint_ms.median | 279 |  |
| checkpoint_ms.slowest | 332 |  |
| checkpoint_ms.runs | 12 |  |
| undo_to_running_ms.median | 445 |  |
| undo_to_running_ms.slowest | 461 |  |
| undo_to_running_ms.runs | 6 |  |
| call_ms_median | 13.2 |  |
| gateway_kills | 3 |  |
| steps_with_gateway_kills | 398 |  |
| asked_twice_and_marked | 1 |  |

## 06-guess

Again: `killtests/06-guess.sh`

| Number | 2026-12-23 | Difference |
| --- | --- | --- |
| charges_asked_once | 2 |  |
| commit_to_true_answer_ms | 3062 |  |
| answer_to_program_ms | 10.8 |  |

## 09-declined

Again: `killtests/09-declined.sh`

| Number | 2026-12-23 | Difference |
| --- | --- | --- |
| orders | 16 |  |
| declined_order | 10 |  |
| ms_for_each_order_on_a_guess | 1135 |  |
| saves_for_a_guess | 38 |  |
| save_ms.median | 427.5 |  |
| save_ms.slowest | 2727 |  |
| rewind_ms | 526 |  |
