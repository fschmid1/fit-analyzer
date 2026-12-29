import Foundation

extension API {
    /// The signed-in athlete.
    public enum Me {
        public static func get() -> Endpoint<UserInfo> {
            Endpoint(.get, "me")
        }

        public static func settings() -> Endpoint<UserSettingsResponse> {
            Endpoint(.get, "me", "settings")
        }

        /// Answers with all settings as stored after the change.
        public static func updateSettings(_ patch: UserSettingsPatch) -> Endpoint<UserSettingsResponse> {
            Endpoint(.patch, "me", "settings", body: .json(patch))
        }

        public static func zones() -> Endpoint<ZonesResponse> {
            Endpoint(.get, "me", "zones")
        }

        public static func setZones(_ body: UpdateZoneOverridesBody) -> Endpoint<ZonesResponse> {
            Endpoint(.put, "me", "zones", body: .json(body))
        }

        public static func resetZones() -> Endpoint<ZonesResponse> {
            Endpoint(.post, "me", "zones", "reset")
        }

        public static func profileChanges() -> Endpoint<ProfileChangesResponse> {
            Endpoint(.get, "me", "profile-changes")
        }

        /// Values derived from all rides, for an athlete who set none.
        public static func athleteEstimates() -> Endpoint<AthleteEstimatesResponse> {
            Endpoint(.get, "me", "athlete-estimates", timeout: 60)
        }

        public static func trainingTimezone() -> Endpoint<TrainingTimezoneResponse> {
            Endpoint(.get, "me", "training-timezone")
        }

        /// - Parameter timezone: An IANA name, e.g. `TimeZone.current.identifier`.
        public static func setTrainingTimezone(_ timezone: String) -> Endpoint<TrainingTimezoneResponse> {
            Endpoint(.patch, "me", "training-timezone", body: .json(UpdateCalendarTimezoneBody(timezone: timezone)))
        }

        public static func resetWaxedChain() -> Endpoint<WaxedChainReminderResponse> {
            Endpoint(.post, "me", "settings", "waxed-chain", "reset")
        }

        public static func sendWaxedChainTest() -> Endpoint<NoContent> {
            Endpoint(.post, "me", "settings", "waxed-chain", "send-test")
        }

        public static func sendProactiveTest() -> Endpoint<NoContent> {
            Endpoint(.post, "me", "settings", "proactive", "send-test")
        }
    }
}
