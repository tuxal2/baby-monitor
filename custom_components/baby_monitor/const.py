"""Constants for the Baby Monitor integration."""

DOMAIN = "baby_monitor"

CONF_SESSION = "session"
CONF_SENSITIVITY = "sensitivity"
CONF_DURATION = "duration"

DEFAULT_SENSITIVITY = 50
DEFAULT_DURATION = 1.0

STATUS_ACTIVE = "active"
STATUS_UNREACHABLE = "server_unreachable"
STATUSES = [
    STATUS_ACTIVE,
    "waiting",
    "stopped",
    "auto_shutdown",
    "lost",
    STATUS_UNREACHABLE,
]
