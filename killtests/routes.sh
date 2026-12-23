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
esac
