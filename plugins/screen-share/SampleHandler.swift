import CoreImage
import CoreMedia
import ReplayKit

// B68.53 — Share screen in a Talyvor call, on an iPhone: the phone's own broadcast hands this extension the screen, and
// it passes each frame to the app over a local socket in the app group, where LiveKit (LKRNScreenCapturer) reads it and
// publishes it encrypted with the call's key. Nothing here leaves the phone; the app encrypts and sends it. When the app
// stops listening (Stop, or the call ended) the broadcast ends with it.
final class SampleHandler: RPBroadcastSampleHandler {
  private var uploader: FrameUploader?

  override func broadcastStarted(withSetupInfo setupInfo: [String: NSObject]?) {
    guard
      let group = Bundle.main.object(forInfoDictionaryKey: "RTCAppGroupIdentifier") as? String,
      let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
    else { return stop() }
    uploader = FrameUploader(path: container.appendingPathComponent("rtc_SSFD").path) { [weak self] in self?.stop() }
  }

  override func processSampleBuffer(_ sampleBuffer: CMSampleBuffer, with sampleBufferType: RPSampleBufferType) {
    if sampleBufferType == .video { uploader?.send(sampleBuffer) }
  }

  override func broadcastFinished() {
    uploader?.close()
    uploader = nil
  }

  private func stop() {
    uploader?.close()
    uploader = nil
    finishBroadcastWithError(NSError(domain: "com.talyvor.screen", code: 0, userInfo: [NSLocalizedDescriptionKey: "You stopped sharing your screen."]))
  }
}
