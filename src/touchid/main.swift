import Foundation
import LocalAuthentication
import CoreGraphics

func unlocked() -> Bool {
    guard let session = CGSessionCopyCurrentDictionary() as? [String: Any],
          session["kCGSSessionOnConsoleKey"] as? Bool == true else { return false }
    return session["CGSSessionScreenIsLocked"] as? Bool != true
}

let context = LAContext()
guard unlocked(), context.canEvaluatePolicy(.deviceOwnerAuthentication, error: nil) else {
    exit(2)
}
guard let reason = String(data: FileHandle.standardInput.readDataToEndOfFile(), encoding: .utf8),
      !reason.isEmpty else { exit(2) }

let observer = DistributedNotificationCenter.default().addObserver(
    forName: Notification.Name("com.apple.screenIsLocked"), object: nil, queue: .main
) { _ in
    context.invalidate()
    exit(2)
}

context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) { ok, error in
    DispatchQueue.main.async {
        guard unlocked() else { exit(2) }
        if ok { exit(0) }
        switch (error as? LAError)?.code {
        case .userCancel, .authenticationFailed: exit(1)
        default: exit(2)
        }
    }
}
DispatchQueue.main.asyncAfter(deadline: .now() + 60) {
    context.invalidate()
    exit(2)
}
RunLoop.main.run()
exit(2)
