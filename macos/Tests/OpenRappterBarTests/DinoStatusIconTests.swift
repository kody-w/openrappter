@testable import OpenRappterBarLib

@MainActor
func runDinoStatusIconTests() {
    suite("Dino resting mood") {
        func mood(connected: Bool = true, cards: Int = 0, available: Bool = true,
                  streaming: Bool = false, busy: Bool = false, waiting: Bool = false) -> DinoStatusIcon.Mood {
            DinoStatusIcon.restingMood(connected: connected, openCards: cards, modelAvailable: available,
                                       streaming: streaming, busy: busy, waiting: waiting)
        }

        test("connection, cards and model availability override chat activity") {
            try expectEqual(mood(connected: false, cards: 2, available: false, streaming: true), .sleeping)
            try expectEqual(mood(cards: 1, available: false, streaming: true), .needsYou)
            try expectEqual(mood(available: false, streaming: true, busy: true), .hungry)
        }

        test("streaming overrides work, then waiting, then idle") {
            try expectEqual(mood(streaming: true, busy: true, waiting: true), .speaking)
            try expectEqual(mood(busy: true, waiting: true), .busy)
            try expectEqual(mood(waiting: true), .thinking)
            try expectEqual(mood(), .idle)
        }

        test("automatic reauth does not hide a rejected token before a successful reply") {
            let chat = ChatViewModel()
            chat.onAuthRequired = {}
            chat.handleChatEvent(ChatEventPayload(runId: "1", sessionKey: "test", state: .error,
                                                   messageText: nil, errorMessage: "Copilot 401"))
            chat.authFlowFinished(succeeded: true)
            try expectEqual(chat.modelAvailable, false)
            chat.handleChatEvent(ChatEventPayload(runId: "2", sessionKey: "test", state: .final_,
                                                   messageText: "OK", errorMessage: nil))
            try expectEqual(chat.modelAvailable, true)
        }
    }
}
