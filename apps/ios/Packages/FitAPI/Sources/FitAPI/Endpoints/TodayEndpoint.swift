extension API {
    public enum Today {
        /// Today's plan, load, health and unread check-ins. The server waits at
        /// most 8 seconds for the calendar, so this suits a background refresh.
        public static func get() -> Endpoint<TodayResponse> {
            Endpoint(.get, "today", timeout: 20)
        }
    }
}
