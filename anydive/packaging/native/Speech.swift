import Foundation
import Speech
import AVFoundation

// All state lives on one queue. JavaScript polls JSON; no foreign callbacks
// cross into V8 from Speech's worker threads.
private let queue = DispatchQueue(label: "app.anydive.speech")
private var current: Listener?

@_cdecl("anydive_speech_info")
public func speechInfo(_ language: UnsafePointer<CChar>, _ out: UnsafeMutablePointer<UInt8>, _ capacity: Int32) -> Int32 {
    let name = String(cString: language)
    let locale = name.isEmpty ? Locale.current : Locale(identifier: name)
    let recognizer = SFSpeechRecognizer(locale: locale)
    let info: [String: Any] = [
        "locale": locale.identifier,
        "supported": recognizer != nil,
        "onDeviceSupported": recognizer?.supportsOnDeviceRecognition ?? false,
        "available": recognizer?.isAvailable ?? false,
        "authorization": SFSpeechRecognizer.authorizationStatus().rawValue,
        "languages": SFSpeechRecognizer.supportedLocales().map { $0.identifier.replacingOccurrences(of: "_", with: "-") }.sorted(),
    ]
    guard let data = try? JSONSerialization.data(withJSONObject: info), data.count <= Int(capacity) else { return -1 }
    data.copyBytes(to: out, count: data.count)
    return Int32(data.count)
}

private final class Listener {
    let id: UInt32
    let locale: Locale
    let localOnly: Bool
    var recognizer: SFSpeechRecognizer?
    var request: SFSpeechAudioBufferRecognitionRequest?
    var task: SFSpeechRecognitionTask?
    var part: UInt32 = 0
    var events: [[String: Any]] = []
    var context: [String] = []
    init(_ id: UInt32, _ locale: Locale, _ localOnly: Bool) {
        self.id = id; self.locale = locale; self.localOnly = localOnly
    }
    func emit(_ event: [String: Any]) {
        if event["type"] as? String == "partial",
           events.last?["type"] as? String == "partial",
           events.last?["id"] as? UInt32 == event["id"] as? UInt32 {
            events.removeLast()
        }
        if events.count >= 128 {
            cancel()
            events = [["type": "error", "code": "overflow"]]
        } else { events.append(event) }
    }
    func cancel() {
        part = 0
        let old = task
        task = nil; request = nil
        old?.cancel()
    }
}

@_cdecl("anydive_speech_open")
public func speechOpen(_ id: UInt32, _ language: UnsafePointer<CChar>, _ localOnly: Bool) {
    let name = String(cString: language)
    let locale = name.isEmpty ? Locale.current : Locale(identifier: name)
    let next = Listener(id, locale, localOnly)
    queue.sync { current?.cancel(); current = next }
    DispatchQueue.main.async {
        SFSpeechRecognizer.requestAuthorization { status in
            queue.async {
                guard current === next else { return }
                guard status == .authorized else {
                    next.emit(["type": "error", "code": "permission"]); return
                }
                guard let recognizer = SFSpeechRecognizer(locale: locale) else {
                    next.emit(["type": "error", "code": "language"]); return
                }
                guard !localOnly || recognizer.supportsOnDeviceRecognition else {
                    next.emit(["type": "error", "code": "on-device"]); return
                }
                guard recognizer.isAvailable else {
                    next.emit(["type": "error", "code": "unavailable"]); return
                }
                next.recognizer = recognizer
                next.emit(["type": "ready", "locale": recognizer.locale.identifier,
                           "onDevice": localOnly, "supportsOnDevice": recognizer.supportsOnDeviceRecognition])
            }
        }
    }
}

@_cdecl("anydive_speech_begin")
public func speechBegin(_ session: UInt32, _ id: UInt32) -> Bool {
    queue.sync {
        guard let c = current, c.id == session, let recognizer = c.recognizer,
              c.task == nil else { return false }
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults = true
        request.requiresOnDeviceRecognition = c.localOnly
        request.taskHint = .dictation
        request.contextualStrings = c.context
        c.part = id; c.request = request
        c.task = recognizer.recognitionTask(with: request) { [weak c] result, error in
            queue.async {
                guard let c = c, current === c, c.part == id else { return }
                if let result = result {
                    let text = String(result.bestTranscription.formattedString.prefix(8000))
                    c.emit(["type": result.isFinal ? "final" : "partial", "id": id, "text": text])
                    if result.isFinal {
                        c.part = 0; c.request = nil; c.task = nil
                        return
                    }
                }
                if let error = error {
                    let failure = error as NSError
                    // A VAD segment can contain only a breath or background noise.
                    // Apple documents 1110 as no speech, not a broken session.
                    if failure.domain == "kAFAssistantErrorDomain" && failure.code == 1110 {
                        c.part = 0; c.request = nil; c.task = nil
                        c.emit(["type": "final", "id": id, "text": ""])
                        return
                    }
                    var details: [[String: Any]] = []
                    var cause: NSError? = failure
                    for _ in 0..<4 {
                        guard let e = cause else { break }
                        details.append(["domain": String(e.domain.prefix(160)), "code": e.code,
                                        "message": String(e.localizedDescription.prefix(500))])
                        cause = e.userInfo[NSUnderlyingErrorKey] as? NSError
                    }
                    c.cancel()
                    c.emit(["type": "error", "id": id, "code": "recognition",
                            "locale": c.locale.identifier, "localOnly": c.localOnly,
                            "details": details])
                }
            }
        }
        return true
    }
}

// A vocabulary update applies to the next segment. Never restart a live
// recognition task or substitute model text for what the microphone heard.
@_cdecl("anydive_speech_context")
public func speechContext(_ session: UInt32, _ json: UnsafePointer<CChar>) -> Int32 {
    let raw = String(cString: json)
    guard raw.utf8.count <= 16384,
          let data = raw.data(using: .utf8),
          let decoded = try? JSONSerialization.jsonObject(with: data),
          let phrases = decoded as? [String] else { return -1 }
    let terms = Array(NSOrderedSet(array: phrases.filter {
        $0.count >= 2 && $0.count <= 64 && $0.rangeOfCharacter(from: .controlCharacters) == nil
    }).array.compactMap { $0 as? String }.prefix(96))
    return queue.sync {
        guard let c = current, c.id == session else { return -1 }
        c.context = terms
        return Int32(terms.count)
    }
}

// Convert a short Chinese name or term to pinyin locally. The output is used
// only as recognition vocabulary, never as a replacement transcript or command.
@_cdecl("anydive_speech_romanize")
public func speechRomanize(_ text: UnsafePointer<CChar>, _ out: UnsafeMutablePointer<UInt8>, _ capacity: Int32) -> Int32 {
    let raw = String(cString: text).trimmingCharacters(in: .whitespacesAndNewlines)
    guard !raw.isEmpty, raw.utf8.count <= 1024,
          let latin = raw.applyingTransform(.toLatin, reverse: false)?
              .applyingTransform(.stripDiacritics, reverse: false) else { return -1 }
    let syllables = latin.lowercased().split(whereSeparator: {
        !$0.isASCII || !$0.isLetter
    }).map(String.init)
    guard !syllables.isEmpty, syllables.allSatisfy({ $0.count <= 12 }),
          let data = try? JSONSerialization.data(withJSONObject: syllables),
          data.count <= Int(capacity) else { return -1 }
    data.copyBytes(to: out, count: data.count)
    return Int32(data.count)
}

@_cdecl("anydive_speech_audio")
public func speechAudio(_ session: UInt32, _ id: UInt32, _ pcm: UnsafePointer<Int16>, _ count: Int32) -> Bool {
    guard count == 480 else { return false }
    return queue.sync {
        guard let c = current, c.id == session, c.part == id, let request = c.request,
              let format = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 24000,
                                         channels: 1, interleaved: false),
              let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 480),
              let channel = buffer.floatChannelData?[0] else { return false }
        buffer.frameLength = 480
        for i in 0..<480 { channel[i] = Float(pcm[i]) / 32768 }
        request.append(buffer)
        return true
    }
}

@_cdecl("anydive_speech_end")
public func speechEnd(_ session: UInt32, _ id: UInt32) {
    queue.sync {
        guard let c = current, c.id == session, c.part == id else { return }
        c.request?.endAudio()
    }
}

@_cdecl("anydive_speech_cancel")
public func speechCancel(_ session: UInt32) {
    queue.sync {
        guard let c = current, c.id == session else { return }
        c.cancel(); c.events.removeAll()
    }
}

@_cdecl("anydive_speech_close")
public func speechClose(_ session: UInt32) {
    queue.sync {
        guard current?.id == session else { return }
        current?.cancel(); current = nil
    }
}

@_cdecl("anydive_speech_read")
public func speechRead(_ session: UInt32, _ out: UnsafeMutablePointer<UInt8>, _ capacity: Int32) -> Int32 {
    queue.sync {
        guard let c = current, c.id == session, let first = c.events.first else { return 0 }
        guard let data = try? JSONSerialization.data(withJSONObject: first),
              data.count <= Int(capacity) else { return -1 }
        data.copyBytes(to: out, count: data.count)
        c.events.removeFirst()
        return Int32(data.count)
    }
}
