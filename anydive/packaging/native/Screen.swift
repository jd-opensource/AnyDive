import Foundation
import ScreenCaptureKit
import CoreImage
import CoreMedia

private let lock = NSLock()
private var current: Capture?
private let context = CIContext(options: [.cacheIntermediates: false])
private func locked<T>(_ f: () -> T) -> T {
    lock.lock()
    defer { lock.unlock() }
    return f()
}
private func now() -> Double { CMClockGetTime(CMClockGetHostTimeClock()).seconds * 1000 }

private final class Capture: NSObject, SCStreamOutput, SCStreamDelegate {
    let id: CGDirectDisplayID
    let queue = DispatchQueue(label: "app.anydive.frames")
    var stream: SCStream?
    var frames: [(Double,CVPixelBuffer)] = []
    var failed = false
    init(_ display: UInt32) { id = display }
    func start() async {
        do {
            let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: false)
            guard let display = content.displays.first(where: { $0.displayID == id }),
                  locked({ current === self }) else { return }
            let own = content.applications.filter { $0.processID == getpid() }
            let filter = SCContentFilter(display: display, excludingApplications: own, exceptingWindows: [])
            let cfg = SCStreamConfiguration()
            let mode = CGDisplayCopyDisplayMode(id)
            cfg.width = mode?.pixelWidth ?? display.width
            cfg.height = mode?.pixelHeight ?? display.height
            cfg.showsCursor = true
            cfg.capturesAudio = false
            cfg.minimumFrameInterval = CMTime(value: 1, timescale: 15)
            cfg.pixelFormat = kCVPixelFormatType_32BGRA
            cfg.queueDepth = 5
            let source = SCStream(filter: filter, configuration: cfg, delegate: self)
            try source.addStreamOutput(self, type: .screen, sampleHandlerQueue: queue)
            try await source.startCapture()
            if !locked({ () -> Bool in
                guard current === self else { return false }
                stream = source
                return true
            }) { try? await source.stopCapture() }
        } catch { locked { failed = true } }
    }
    func stream(_ stream: SCStream, didStopWithError error: Error) {
        locked { failed = true }
    }
    func stream(_ stream: SCStream, didOutputSampleBuffer sample: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .screen, sample.isValid, let buffer = sample.imageBuffer,
              let meta = CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false) as? [[SCStreamFrameInfo:Any]],
              let status = meta.first?[.status] as? Int, status == SCFrameStatus.complete.rawValue else { return }
        let pts = sample.presentationTimeStamp.seconds * 1000
        locked {
            guard current === self else { return }
            frames.append((pts,buffer))
            if frames.count > 2 { frames.removeFirst() }
        }
    }
}

@_cdecl("anydive_start")
public func start(_ display: UInt32) {
    stop()
    let next = Capture(display)
    locked { current = next }
    Task { await next.start() }
}
@_cdecl("anydive_stop")
public func stop() {
    let previous = locked { () -> SCStream? in
        defer { current = nil }
        return current?.stream
    }
    if let stream = previous { Task { try? await stream.stopCapture() } }
}
@_cdecl("anydive_time")
public func clockTime() -> Double { now() }

@_cdecl("anydive_read")
public func readFrame(_ id: UInt32, _ after: Double, _ x: Int32, _ y: Int32, _ w: Int32, _ h: Int32,
                      _ out: UnsafeMutableRawPointer, _ capacity: Int32) -> Int32 {
    readImage(id, after, x, y, w, h, out, capacity, false)
}

// [timestamp:f64, encodeMs:f64, overviewLength:u32, overview JPEG, detail JPEG]
// Both encodes retain the same CVPixelBuffer, even during a window transition.
@_cdecl("anydive_pair")
public func readPair(_ id: UInt32, _ after: Double, _ x: Int32, _ y: Int32, _ w: Int32, _ h: Int32,
                    _ out: UnsafeMutableRawPointer, _ capacity: Int32) -> Int32 {
    readImage(id, after, x, y, w, h, out, capacity, true)
}

private func readImage(_ id: UInt32, _ after: Double, _ x: Int32, _ y: Int32, _ w: Int32, _ h: Int32,
                      _ out: UnsafeMutableRawPointer, _ capacity: Int32, _ both: Bool) -> Int32 {
    return autoreleasepool {
        let deadline = now() + 180
        while now() < deadline {
            guard let pair = locked({ () -> (Double,CVPixelBuffer?)? in
                guard let c = current, c.id == id, !c.failed else { return nil }
                if let (ts,buf) = c.frames.last, ts > after && ts <= now()+5 { return (ts,buf) }
                return (0,nil)
            }) else { return -1 }
            if let buf = pair.1 {
                let encodeStart=now()
                var image = CIImage(cvPixelBuffer: buf)
                let width = image.extent.width, height = image.extent.height
                let scale = min(1.0,1440/max(width,height))
                let overview = image.transformed(by: CGAffineTransform(scaleX:scale,y:scale))
                if w > 0 && h > 0 {
                    image = image.cropped(to: CGRect(x:width*CGFloat(x)/1000, y:height*CGFloat(1000-y-h)/1000,
                        width:width*CGFloat(w)/1000,height:height*CGFloat(h)/1000).integral)
                } else {
                    image = overview
                }
                guard let data = context.jpegRepresentation(of:image,colorSpace:CGColorSpaceCreateDeviceRGB(),
                  options:[kCGImageDestinationLossyCompressionQuality as CIImageRepresentationOption: w>0 ? 0.93 : 0.78]),
                  data.count + 16 <= Int(capacity) else { return -2 }
                if both {
                    guard let full = context.jpegRepresentation(of:overview,colorSpace:CGColorSpaceCreateDeviceRGB(),
                          options:[kCGImageDestinationLossyCompressionQuality as CIImageRepresentationOption: 0.78]),
                          20 + full.count + data.count <= Int(capacity) else { return -2 }
                    out.storeBytes(of:pair.0,as:Double.self)
                    out.storeBytes(of:now()-encodeStart,toByteOffset:8,as:Double.self)
                    out.storeBytes(of:UInt32(full.count),toByteOffset:16,as:UInt32.self)
                    full.copyBytes(to:out.advanced(by:20).assumingMemoryBound(to:UInt8.self),count:full.count)
                    data.copyBytes(to:out.advanced(by:20+full.count).assumingMemoryBound(to:UInt8.self),count:data.count)
                    return Int32(full.count+data.count)
                }
                out.storeBytes(of:pair.0,as:Double.self)
                out.storeBytes(of:now()-encodeStart,toByteOffset:8,as:Double.self)
                data.copyBytes(to:out.advanced(by:16).assumingMemoryBound(to:UInt8.self),count:data.count)
                return Int32(data.count)
            }
            Thread.sleep(forTimeInterval:0.005)
        }
        return 0
    }
}
