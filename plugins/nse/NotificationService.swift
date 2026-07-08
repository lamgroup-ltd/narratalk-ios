import UserNotifications

/// Notification Service Extension (E2EE Directive P0.5, native half, build 24).
///
/// Today every push is cleartext (payload version pv "1") and this extension passes it
/// through untouched. When the encrypted envelope ships (pv "2", Phase 3+), the decrypt
/// happens HERE: the payload carries an `enc` blob, this extension unwraps it with the
/// device key and rewrites title/body before display, so Apple relays only ciphertext.
/// Shipping the target now proves the build/signing pipeline years before the crypto,
/// and pushes do not set mutable-content yet, so this code does not even run until the
/// server starts asking for mutation.
class NotificationService: UNNotificationServiceExtension {
  var contentHandler: ((UNNotificationContent) -> Void)?
  var bestAttemptContent: UNMutableNotificationContent?

  override func didReceive(
    _ request: UNNotificationRequest,
    withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void
  ) {
    self.contentHandler = contentHandler
    bestAttemptContent = request.content.mutableCopy() as? UNMutableNotificationContent
    // pv "1": cleartext, pass through. pv "2" (future): decrypt before display.
    contentHandler(bestAttemptContent ?? request.content)
  }

  override func serviceExtensionTimeWillExpire() {
    // Out of time: deliver the best we have rather than the system's fallback.
    if let contentHandler = contentHandler, let bestAttemptContent = bestAttemptContent {
      contentHandler(bestAttemptContent)
    }
  }
}
