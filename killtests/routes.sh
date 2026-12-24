# What the gateway must let the machines ask for in one kill-test. Source it before infra/up.sh; do not run it:
#
#   ( source killtests/routes.sh 09-declined; infra/up.sh )
#
# The tests that are not named here need what infra/up.sh sets up by itself.
# shellcheck shell=bash
unset ROUTES SITES VARIABLES
case "$1" in
    06-guess)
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
esac
