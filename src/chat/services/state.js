// The little the page has to remember between turns.
//
// Only the session id, and only because rating a reply has to say which
// conversation it belongs to. The prompt component learns it when a turn
// finishes; the rating component reads it when someone presses a button,
// which can be a minute later. Passing it down through three components
// to get between those two points would be worse than this.
//
// Everything else the page knows, it knows from the server.
window.State = {
    session: null,
};
