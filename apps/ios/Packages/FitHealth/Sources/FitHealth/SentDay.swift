import FitAPI

extension HealthKind {
    /// What a day loses with its last sample of this kind. The heart rates of a
    /// night mean nothing without it.
    var values: Set<HealthSyncValue> {
        switch self {
        case .sleep: [.sleep, .sleepHeartRate, .morningHeartRate]
        case .restingHeartRate: [.restingHeartRate]
        case .hrv: [.hrvMs]
        case .respiratoryRate: [.respiratoryRate]
        case .spo2: [.spo2]
        case .wristTemperature, .bodyTemperature: [.temperatureC]
        case .weight: [.weightKg]
        case .workouts, .heartRate: []
        }
    }
}

/// Does to a day what the server does with an upload.
extension HealthSyncDay {
    var isEmpty: Bool { !HealthSyncValue.allCases.contains(where: has) }

    func has(_ value: HealthSyncValue) -> Bool {
        switch value {
        case .restingHeartRate: restingHeartRate != nil
        case .sleepHeartRate: sleepHeartRate != nil
        case .morningHeartRate: morningHeartRate != nil
        case .hrvMs: hrvMs != nil
        case .respiratoryRate: respiratoryRate != nil
        case .spo2: spo2 != nil
        case .temperatureC: temperatureC != nil
        case .weightKg: weightKg != nil
        case .sleep: sleep != nil
        }
    }

    /// This day after an upload of `new`: what that does not have stays, unless
    /// it is cleared.
    func updated(with new: HealthSyncDay) -> HealthSyncDay {
        func value<Value>(_ name: HealthSyncValue, _ path: KeyPath<HealthSyncDay, Value?>) -> Value? {
            new[keyPath: path] ?? (new.cleared?.contains(name) == true ? nil : self[keyPath: path])
        }
        return HealthSyncDay(
            date: date, restingHeartRate: value(.restingHeartRate, \.restingHeartRate),
            sleepHeartRate: value(.sleepHeartRate, \.sleepHeartRate),
            morningHeartRate: value(.morningHeartRate, \.morningHeartRate), hrvMs: value(.hrvMs, \.hrvMs),
            respiratoryRate: value(.respiratoryRate, \.respiratoryRate), spo2: value(.spo2, \.spo2),
            temperatureC: value(.temperatureC, \.temperatureC), weightKg: value(.weightKg, \.weightKg),
            sleep: value(.sleep, \.sleep))
    }
}
