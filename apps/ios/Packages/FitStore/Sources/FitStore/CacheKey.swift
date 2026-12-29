import FitAPI
import Foundation

/// Names one cached document and says what is in it.
public struct CacheKey<Value: Codable & Sendable>: Sendable {
    let name: String
    /// One of many, such as a single ride. Only the most recently used are kept.
    let isDetail: Bool
}

extension CacheKey where Value == [ActivityListItem] {
    public static var activities: Self { Self(name: "activities", isDetail: false) }
}

extension CacheKey where Value == StoredActivity {
    public static func activity(_ id: String) -> Self { Self(name: "activity/\(id)", isDetail: true) }
}

extension CacheKey where Value == TrainingPlanResponse {
    public static var plan: Self { Self(name: "plan", isDetail: false) }
}

extension CacheKey where Value == CoachCheckinsResponse {
    public static var checkins: Self { Self(name: "checkins", isDetail: false) }
}

extension CacheKey where Value == [TrainerThread] {
    public static func threads(_ activityId: String) -> Self {
        Self(name: "threads/\(activityId)", isDetail: activityId != TrainerThread.generalActivityId)
    }
}

extension CacheKey where Value == TrainerChatHistory {
    public static func history(_ threadId: String) -> Self { Self(name: "history/\(threadId)", isDetail: true) }
}
