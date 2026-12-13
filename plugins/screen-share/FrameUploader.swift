import CoreImage
import CoreMedia
import Foundation
import ReplayKit

// B68.53 — one frame at a time to the app's socket, framed as LKRNScreenCapturer reads it: an HTTP-style message with
// Content-Length, Buffer-Width, Buffer-Height and Buffer-Orientation, and the frame as a JPEG. A frame that comes while
// the last is still being written is dropped, so a slow app never backs up the broadcast.
final class FrameUploader {
  private let queue = DispatchQueue(label: "com.talyvor.screen.upload")
  private let context = CIContext(options: [.cacheIntermediates: false])
  private let onClose: () -> Void
  private var socket: Int32 = -1
  private var busy = false
  private var closed = false

  init(path: String, onClose: @escaping () -> Void) {
    self.onClose = onClose
    queue.async { self.connect(path) }
  }

  func send(_ buffer: CMSampleBuffer) {
    guard let pixels = CMSampleBufferGetImageBuffer(buffer) else { return }
    let orientation = (CMGetAttachment(buffer, key: RPVideoSampleOrientationKey as CFString, attachmentModeOut: nil) as? NSNumber)?.uint32Value ?? 1
    queue.async {
      guard !self.busy, !self.closed, self.socket >= 0 else { return }
      self.busy = true
      defer { self.busy = false }
      guard let message = self.frame(pixels, orientation: orientation) else { return }
      if !self.write(message) { self.finish() }
    }
  }

  func close() {
    queue.async {
      self.closed = true
      if self.socket >= 0 { Darwin.close(self.socket) }
      self.socket = -1
    }
  }

  // The app starts listening as the broadcast starts: a few tries before giving up.
  private func connect(_ path: String) {
    for _ in 0..<20 {
      if closed { return }
      let fd = Darwin.socket(AF_UNIX, SOCK_STREAM, 0)
      guard fd >= 0 else { break }
      var on: Int32 = 1
      setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &on, socklen_t(MemoryLayout<Int32>.size))
      var address = sockaddr_un()
      address.sun_family = sa_family_t(AF_UNIX)
      let bytes = Array(path.utf8)
      guard bytes.count < MemoryLayout.size(ofValue: address.sun_path) else {
        Darwin.close(fd)
        break
      }
      withUnsafeMutableBytes(of: &address.sun_path) { raw in
        raw.copyBytes(from: bytes)
        raw[bytes.count] = 0
      }
      let ok = withUnsafePointer(to: &address) {
        $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { Darwin.connect(fd, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) }
      }
      if ok == 0 {
        socket = fd
        return
      }
      Darwin.close(fd)
      Thread.sleep(forTimeInterval: 0.25)
    }
    finish()
  }

  private func frame(_ pixels: CVPixelBuffer, orientation: UInt32) -> Data? {
    // Half size, as a phone's screen is far sharper than a call needs.
    let image = CIImage(cvPixelBuffer: pixels).transformed(by: CGAffineTransform(scaleX: 0.5, y: 0.5))
    guard
      let space = CGColorSpace(name: CGColorSpace.sRGB),
      let jpeg = context.jpegRepresentation(of: image, colorSpace: space, options: [kCGImageDestinationLossyCompressionQuality as CIImageRepresentationOption: 0.6])
    else { return nil }
    let message = CFHTTPMessageCreateResponse(nil, 200, nil, kCFHTTPVersion1_1).takeRetainedValue()
    let header = { (name: String, value: String) in CFHTTPMessageSetHeaderFieldValue(message, name as CFString, value as CFString) }
    header("Content-Length", String(jpeg.count))
    header("Buffer-Width", String(Int(image.extent.width)))
    header("Buffer-Height", String(Int(image.extent.height)))
    header("Buffer-Orientation", String(orientation))
    CFHTTPMessageSetBody(message, jpeg as CFData)
    return CFHTTPMessageCopySerializedMessage(message)?.takeRetainedValue() as Data?
  }

  private func write(_ data: Data) -> Bool {
    data.withUnsafeBytes { raw in
      var sent = 0
      while sent < raw.count {
        let n = Darwin.write(socket, raw.baseAddress! + sent, raw.count - sent)
        if n <= 0 { return false }
        sent += n
      }
      return true
    }
  }

  private func finish() {
    if closed { return }
    closed = true
    if socket >= 0 { Darwin.close(socket) }
    socket = -1
    onClose()
  }
}
