# "Turn it off and on again." The shop runs again, and has forgotten every order.
kill "$SHOP_PID"
sh "$(dirname "$0")/../start.sh"
