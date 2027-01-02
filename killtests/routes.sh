# What the gateway must let the machines ask for in one kill-test. Source it before infra/up.sh; do not run it:
#
#   ( source killtests/routes.sh 09-declined; infra/up.sh )
#
# The tests that are not named here need what infra/up.sh sets up by itself.
# shellcheck shell=bash
unset ROUTES SITES VARIABLES GROUP CLOCK
case "$1" in
    06-guess | 20-capture-restore)
        export SITES="api.payments.example"
        export ROUTES='{ "api.payments.example" = { url = "http://127.0.0.1:9300", guess = "{\"status\":\"paid\"}" } }' ;;
    09-declined)
        export SITES="api.payments.example api.shipping.example"
        export ROUTES='{ "api.payments.example" = { url = "http://127.0.0.1:9200", idempotent = true, guess = "{\"status\":\"paid\",\"id\":\"@id\"}" }, "api.shipping.example" = { url = "http://127.0.0.1:9200", idempotent = true } }' ;;
    10-agent-memory | 11-a-person-says-no)
        # The agent's model is asked at once. MODEL and MODEL_VARIABLES name the real one and where its key is
        # (infra/model-key.sh); left out, it is our stand-in, killtests/claude.ts.
        export SITES="api.payments.example api.mail.example api.anthropic.com"
        export VARIABLES=${MODEL_VARIABLES:-'{ MODEL_KEY = "the-key-of-the-stand-in" }'}
        export ROUTES='{ "api.payments.example" = { url = "http://127.0.0.1:9500", idempotent = true, guess = "{\"status\":\"refunded\",\"id\":\"@id\"}" }, "api.mail.example" = { url = "http://127.0.0.1:9500", idempotent = true, guess = "{\"status\":\"queued\"}" }, "api.anthropic.com" = { url = "'"${MODEL:-http://127.0.0.1:9510}"'", token = "MODEL_KEY", header = "x-api-key", atOnce = ["POST /v1/messages"] } }' ;;
    12-real-job | 12-real-job-waiting)
        # The same, and the bank says "paid". For the agent that waits for approval, nothing is held or guessed: the person is
        # in the way of the bank and the mail company themselves (killtests/traps/world.ts).
        export SITES="api.payments.example api.mail.example api.anthropic.com"
        export VARIABLES=${MODEL_VARIABLES:-'{ MODEL_KEY = "the-key-of-the-stand-in" }'}
        bank_says='guess = "{\"status\":\"paid\",\"id\":\"@id\"}"' mail_says='guess = "{\"status\":\"queued\"}"'
        if [ "$1" = 12-real-job-waiting ]; then bank_says='atOnce = ["POST /v1/transfers"]' mail_says='atOnce = ["POST /v1/mails"]'; fi
        export ROUTES='{ "api.payments.example" = { url = "http://127.0.0.1:9500", idempotent = true, '"$bank_says"' }, "api.mail.example" = { url = "http://127.0.0.1:9500", idempotent = true, '"$mail_says"' }, "api.anthropic.com" = { url = "'"${MODEL:-http://127.0.0.1:9510}"'", token = "MODEL_KEY", header = "x-api-key", atOnce = ["POST /v1/messages"] } }' ;;
    13-a-group)
        # A name belongs to one machine for good, so each time the machines have names of their own. The test asks the gateway for them.
        run=$(date +%s)
        export SITES="api.payments.example api.shipping.example"
        export ROUTES='{ "api.payments.example" = { url = "http://127.0.0.1:9200", idempotent = true, guess = "{\"status\":\"paid\",\"id\":\"@id\"}" }, "api.shipping.example" = { url = "http://127.0.0.1:9200", idempotent = true } }'
        export GROUP='{ "shop-'$run'.internal" = 8080, "warehouse-'$run'.internal" = 8080, "books-'$run'.internal" = 8080, "counter-'$run'.internal" = 8080 }' ;;
    spread-bench)
        # The spread benchmark: a shop and BENCH_N hearers in a chain, plus BENCH_QUIET that never hear anything
        # (killtests/spread-bench.sh). A name belongs to one machine for good, so each run has names of its own.
        run=$(date +%s) group="\"shop-$run.internal\" = 8080"
        for i in $(seq "${BENCH_QUIET:-1}"); do group+=", \"q$i-$run.internal\" = 8080"; done
        for i in $(seq "${BENCH_N:?BENCH_N: how many machines hear the lie}"); do group+=", \"h$i-$run.internal\" = 8080"; done
        export SITES="api.payments.example"
        export ROUTES='{ "api.payments.example" = { url = "http://127.0.0.1:9200", idempotent = true, guess = "{\"status\":\"paid\",\"id\":\"@id\"}" } }'
        export GROUP="{ ${group#, } }" ;;
    14-three-ways)
        # Three groups of four. The first has a bank that says "paid" at once and no later, and nothing of its is held or guessed.
        run=$(date +%s) group=
        for way in error all ours; do for name in shop warehouse books counter; do group+=", \"$name-$way-$run.internal\" = 8080"; done; done
        export SITES="api.payments.example api.shipping.example late.payments.example now.shipping.example"
        export ROUTES='{ "api.payments.example" = { url = "http://127.0.0.1:9200", idempotent = true, guess = "{\"status\":\"paid\",\"id\":\"@id\"}" }, "api.shipping.example" = { url = "http://127.0.0.1:9200", idempotent = true }, "late.payments.example" = { url = "http://127.0.0.1:9200", atOnce = ["POST /late/v1/charges"] }, "now.shipping.example" = { url = "http://127.0.0.1:9200", atOnce = ["POST /v1/parcels"] } }'
        export GROUP="{ ${group#, } }" ;;
    15-a-person-picks)
        # Three groups of four, one for each payment that can be refused. In the shop is an AI: its model is asked at once, as in 10.
        run=$(date +%s) group=
        for way in one two three; do for name in shop warehouse buyer workshop; do group+=", \"$name-$way-$run.internal\" = 8080"; done; done
        export SITES="api.payments.example api.shipping.example api.factory.example api.mail.example api.anthropic.com"
        export VARIABLES=${MODEL_VARIABLES:-'{ MODEL_KEY = "the-key-of-the-stand-in" }'}
        there='{ url = "http://127.0.0.1:9500", idempotent = true'
        export ROUTES='{ "api.payments.example" = '"$there"', guess = "{\"status\":\"paid\",\"id\":\"@id\"}" }, "api.shipping.example" = '"$there"' }, "api.factory.example" = '"$there"' }, "api.mail.example" = '"$there"' }, "api.anthropic.com" = { url = "'"${MODEL:-http://127.0.0.1:9510}"'", token = "MODEL_KEY", header = "x-api-key", atOnce = ["POST /v1/messages"] } }'
        export GROUP="{ ${group#, } }" ;;
    20-guest-clock)
        # The gateway's routes stay as they are: the canary asks api.payments.example as in every test.
        # CLOCK=yes tells infra/up.sh to also register the clock host service (killtests/20-guest-clock.sh).
        export CLOCK=yes ;;
    16-load)
        # One website, two doors: a guess, so every request is held and the machine saved, and a pass-through,
        # so a request costs only the gateway's door. Both stand for the same stand-in site on 9300.
        export SITES="api.payments.example api.pass.example"
        export ROUTES='{ "api.payments.example" = { url = "http://127.0.0.1:9300", guess = "{\"status\":\"paid\"}" }, "api.pass.example" = { url = "http://127.0.0.1:9300", atOnce = ["POST /v1/charges"] } }' ;;
esac
