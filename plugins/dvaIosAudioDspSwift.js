/**
 * Native Swift real-time Audio DSP + On-Device AI Auto-Balance + Dual MP4/HLS Engine
 * Injected into ExpoVideo (VideoPlayer.swift) via plugins/withIosNativeProxy.js.
 *
 * Pure Apple frameworks only: AVFoundation, AudioToolbox, CoreMedia, Accelerate, CommonCrypto.
 * - MP4 / progressive / offline / AVMutableComposition: MTAudioProcessingTap on AVPlayerItem.audioMix (0ms drift).
 * - HLS (.m3u8 .ts / fMP4): On-demand segment audio demuxer + AVAudioFile decoder + shared DSP + AVAudioEngine
 *   with PLL time-sync and automatic instant fallback to native AVPlayer audio on AirPlay/seek/error.
 */

const DVA_AUDIO_DSP_SWIFT = `
#if !os(tvOS)
import AudioToolbox
import MediaToolbox
import Accelerate
#if canImport(CommonCrypto)
import CommonCrypto
#endif
#if canImport(UIKit)
import UIKit
#endif

internal enum DvaAudioAiModeBit {
  static let dialogue: UInt8 = 1 << 0 // 1
  static let reverb: UInt8   = 1 << 1 // 2
  static let bass: UInt8     = 1 << 2 // 4
  static let loudness: UInt8 = 1 << 3 // 8
  static let balanced: UInt8 = 1 << 4 // 16
  static let all: UInt8      = 0x1F   // 31
}

internal struct DvaAudioDspParams: Equatable, Sendable {
  var enabled: Bool = false
  var preattach: Bool = false
  var aiEnabled: Bool = false
  var aiAuto: Bool = true
  var aiModesMask: UInt8 = DvaAudioAiModeBit.all
  var aiStrength: Int = 1 // 0=light, 1=medium, 2=strong(TikTok)
  var subtitleSpeaking: Bool = false
  var clarity: Float = 0       // 0..100
  var ambience: Float = 0      // 0..100
  var surround: Float = 0      // 0..100
  var dynamicBoost: Float = 0  // 0..100
  var bassBoost: Float = 0     // 0..100
  var eq0: Float = 0 // 86 Hz   (-12..+12 dB)
  var eq1: Float = 0 // 160 Hz
  var eq2: Float = 0 // 280 Hz
  var eq3: Float = 0 // 500 Hz
  var eq4: Float = 0 // 900 Hz
  var eq5: Float = 0 // 1800 Hz
  var eq6: Float = 0 // 3500 Hz
  var eq7: Float = 0 // 7000 Hz
  var eq8: Float = 0 // 14000 Hz

  static func parse(json: String) -> DvaAudioDspParams {
    var out = DvaAudioDspParams()
    let trimmed = json.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty,
          let data = trimmed.data(using: .utf8),
          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
      return out
    }
    func readBool(_ key: String, _ def: Bool) -> Bool {
      if let b = obj[key] as? Bool { return b }
      if let n = obj[key] as? NSNumber { return n.boolValue }
      if let s = (obj[key] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
        if s == "true" || s == "1" || s == "yes" { return true }
        if s == "false" || s == "0" || s == "no" { return false }
      }
      return def
    }
    func readFloat(_ key: String, _ lo: Float, _ hi: Float, _ def: Float = 0) -> Float {
      let raw: Double
      if let n = obj[key] as? NSNumber {
        raw = n.doubleValue
      } else if let s = obj[key] as? String, let d = Double(s) {
        raw = d
      } else {
        return def
      }
      if !raw.isFinite { return def }
      return max(lo, min(hi, Float(raw)))
    }
    out.enabled = readBool("enabled", false)
    out.preattach = readBool("preattach", false)
    out.aiEnabled = readBool("aiEnabled", false)
    out.aiAuto = readBool("aiAuto", true)
    out.subtitleSpeaking = readBool("subtitleSpeaking", false)

    var parsedMask: UInt8 = 0
    if let modesArr = obj["aiModes"] as? [Any] {
      for item in modesArr {
        guard let mode = (item as? String)?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() else {
          continue
        }
        switch mode {
        case "dialogue": parsedMask |= DvaAudioAiModeBit.dialogue
        case "reverb": parsedMask |= DvaAudioAiModeBit.reverb
        case "bass": parsedMask |= DvaAudioAiModeBit.bass
        case "loudness": parsedMask |= DvaAudioAiModeBit.loudness
        case "balanced": parsedMask |= DvaAudioAiModeBit.balanced
        default: break
        }
      }
    }
    if out.aiAuto {
      out.aiModesMask = DvaAudioAiModeBit.all
    } else if parsedMask != 0 {
      out.aiModesMask = parsedMask
    } else {
      out.aiModesMask = 0
    }

    if let sStr = obj["aiStrength"] as? String {
      switch sStr.lowercased() {
      case "light", "nhe": out.aiStrength = 0
      case "strong", "manh", "tiktok": out.aiStrength = 2
      default: out.aiStrength = 1
      }
    } else if let sNum = obj["aiStrength"] as? NSNumber {
      out.aiStrength = max(0, min(2, sNum.intValue))
    }
    out.clarity = readFloat("clarity", 0, 100, 0)
    out.ambience = readFloat("ambience", 0, 100, 0)
    out.surround = readFloat("surround", 0, 100, 0)
    out.dynamicBoost = readFloat("dynamicBoost", 0, 100, 0)
    out.bassBoost = readFloat("bassBoost", 0, 100, 0)
    if let eqArr = obj["eq"] as? [Any], eqArr.count >= 9 {
      func eqAt(_ i: Int) -> Float {
        if let n = eqArr[i] as? NSNumber, n.doubleValue.isFinite {
          return max(-12, min(12, n.floatValue))
        }
        return 0
      }
      out.eq0 = eqAt(0)
      out.eq1 = eqAt(1)
      out.eq2 = eqAt(2)
      out.eq3 = eqAt(3)
      out.eq4 = eqAt(4)
      out.eq5 = eqAt(5)
      out.eq6 = eqAt(6)
      out.eq7 = eqAt(7)
      out.eq8 = eqAt(8)
    }
    return out
  }

  func eqBand(_ index: Int) -> Float {
    switch index {
    case 0: return eq0
    case 1: return eq1
    case 2: return eq2
    case 3: return eq3
    case 4: return eq4
    case 5: return eq5
    case 6: return eq6
    case 7: return eq7
    case 8: return eq8
    default: return 0
    }
  }
}

internal enum DvaAudioOutputRoute: String, Sendable {
  case speaker
  case headphones
  case airplay

  static func detectCurrent() -> DvaAudioOutputRoute {
    let outputs = AVAudioSession.sharedInstance().currentRoute.outputs
    for out in outputs {
      switch out.portType {
      case .airPlay, .HDMI:
        return .airplay
      case .headphones, .bluetoothA2DP, .bluetoothLE, .bluetoothHFP, .usbAudio, .lineOut, .carAudio:
        return .headphones
      default:
        break
      }
    }
    return .speaker
  }
}

internal struct DvaAudioTelemetry: Sendable {
  var active: Bool = false
  var engineMode: String = "bypass" // "mp4_tap" | "hls_engine" | "hls_preparing" | "fallback" | "bypass"
  var route: String = "speaker"     // "speaker" | "headphones" | "airplay"
  var aiScene: String = "balanced"  // "dialogue" | "action" | "quiet" | "balanced"
  var aiActiveModes: [String] = []  // ["dialogue", "reverb", "bass", "loudness", "balanced"]
  var gainBoostDb: Double = 0.0
}

// MARK: - Precision Biquad IIR Filter (Direct Form II Transposed, Double internal state)

private struct DvaBiquad {
  var b0: Double = 1.0
  var b1: Double = 0.0
  var b2: Double = 0.0
  var a1: Double = 0.0
  var a2: Double = 0.0
  var isBypass: Bool = true

  private var z1L: Double = 0.0
  private var z2L: Double = 0.0
  private var z1R: Double = 0.0
  private var z2R: Double = 0.0

  mutating func resetState() {
    z1L = 0; z2L = 0; z1R = 0; z2R = 0
  }

  mutating func setBypass() {
    b0 = 1.0; b1 = 0.0; b2 = 0.0; a1 = 0.0; a2 = 0.0
    isBypass = true
  }

  mutating func setPeaking(freq: Double, q: Double, gainDb: Double, sampleRate: Double) {
    if abs(gainDb) < 0.04 || sampleRate < 8000 {
      setBypass()
      return
    }
    let f = max(20.0, min(sampleRate * 0.45, freq))
    let w0 = 2.0 * Double.pi * f / sampleRate
    let cosW0 = cos(w0)
    let sinW0 = sin(w0)
    let a = pow(10.0, gainDb / 40.0)
    let alpha = sinW0 / (2.0 * max(0.2, q))

    let a0 = 1.0 + alpha / a
    guard abs(a0) > 1e-12 else { setBypass(); return }
    b0 = (1.0 + alpha * a) / a0
    b1 = (-2.0 * cosW0) / a0
    b2 = (1.0 - alpha * a) / a0
    a1 = (-2.0 * cosW0) / a0
    a2 = (1.0 - alpha / a) / a0
    isBypass = false
  }

  mutating func setLowShelf(freq: Double, slope: Double, gainDb: Double, sampleRate: Double) {
    if abs(gainDb) < 0.04 || sampleRate < 8000 {
      setBypass()
      return
    }
    let f = max(20.0, min(sampleRate * 0.42, freq))
    let w0 = 2.0 * Double.pi * f / sampleRate
    let cosW0 = cos(w0)
    let sinW0 = sin(w0)
    let a = pow(10.0, gainDb / 40.0)
    let s = max(0.25, min(1.5, slope))
    let alpha = (sinW0 / 2.0) * sqrt(max(0.001, (a + 1.0 / a) * (1.0 / s - 1.0) + 2.0))
    let twoSqrtAAlpha = 2.0 * sqrt(a) * alpha

    let a0 = (a + 1.0) + (a - 1.0) * cosW0 + twoSqrtAAlpha
    guard abs(a0) > 1e-12 else { setBypass(); return }
    b0 = (a * ((a + 1.0) - (a - 1.0) * cosW0 + twoSqrtAAlpha)) / a0
    b1 = (2.0 * a * ((a - 1.0) - (a + 1.0) * cosW0)) / a0
    b2 = (a * ((a + 1.0) - (a - 1.0) * cosW0 - twoSqrtAAlpha)) / a0
    a1 = (-2.0 * ((a - 1.0) + (a + 1.0) * cosW0)) / a0
    a2 = ((a + 1.0) + (a - 1.0) * cosW0 - twoSqrtAAlpha) / a0
    isBypass = false
  }

  mutating func setHighShelf(freq: Double, slope: Double, gainDb: Double, sampleRate: Double) {
    if abs(gainDb) < 0.04 || sampleRate < 8000 {
      setBypass()
      return
    }
    let f = max(20.0, min(sampleRate * 0.45, freq))
    let w0 = 2.0 * Double.pi * f / sampleRate
    let cosW0 = cos(w0)
    let sinW0 = sin(w0)
    let a = pow(10.0, gainDb / 40.0)
    let s = max(0.25, min(1.5, slope))
    let alpha = (sinW0 / 2.0) * sqrt(max(0.001, (a + 1.0 / a) * (1.0 / s - 1.0) + 2.0))
    let twoSqrtAAlpha = 2.0 * sqrt(a) * alpha

    let a0 = (a + 1.0) - (a - 1.0) * cosW0 + twoSqrtAAlpha
    guard abs(a0) > 1e-12 else { setBypass(); return }
    b0 = (a * ((a + 1.0) + (a - 1.0) * cosW0 + twoSqrtAAlpha)) / a0
    b1 = (-2.0 * a * ((a - 1.0) + (a + 1.0) * cosW0)) / a0
    b2 = (a * ((a + 1.0) + (a - 1.0) * cosW0 - twoSqrtAAlpha)) / a0
    a1 = (2.0 * ((a - 1.0) - (a + 1.0) * cosW0)) / a0
    a2 = ((a + 1.0) - (a - 1.0) * cosW0 - twoSqrtAAlpha) / a0
    isBypass = false
  }

  mutating func setHighPass(freq: Double, q: Double, sampleRate: Double) {
    if sampleRate < 8000 || freq <= 5.0 {
      setBypass()
      return
    }
    let f = max(12.0, min(sampleRate * 0.42, freq))
    let w0 = 2.0 * Double.pi * f / sampleRate
    let cosW0 = cos(w0)
    let sinW0 = sin(w0)
    let alpha = sinW0 / (2.0 * max(0.3, q))
    let a0 = 1.0 + alpha
    guard abs(a0) > 1e-12 else { setBypass(); return }
    b0 = ((1.0 + cosW0) * 0.5) / a0
    b1 = (-(1.0 + cosW0)) / a0
    b2 = ((1.0 + cosW0) * 0.5) / a0
    a1 = (-2.0 * cosW0) / a0
    a2 = (1.0 - alpha) / a0
    isBypass = false
  }

  mutating func setBandPass(freq: Double, q: Double, sampleRate: Double) {
    if sampleRate < 8000 {
      setBypass()
      return
    }
    let f = max(20.0, min(sampleRate * 0.42, freq))
    let w0 = 2.0 * Double.pi * f / sampleRate
    let cosW0 = cos(w0)
    let sinW0 = sin(w0)
    let alpha = sinW0 / (2.0 * max(0.3, q))
    let a0 = 1.0 + alpha
    guard abs(a0) > 1e-12 else { setBypass(); return }
    b0 = alpha / a0
    b1 = 0.0
    b2 = -alpha / a0
    a1 = (-2.0 * cosW0) / a0
    a2 = (1.0 - alpha) / a0
    isBypass = false
  }

  @inline(__always)
  mutating func processStereo(_ l: Double, _ r: Double) -> (Double, Double) {
    if isBypass { return (l, r) }
    let outL = b0 * l + z1L
    z1L = b1 * l - a1 * outL + z2L
    z2L = b2 * l - a2 * outL
    let outR = b0 * r + z1R
    z1R = b1 * r - a1 * outR + z2R
    z2R = b2 * r - a2 * outR
    return (outL, outR)
  }

  @inline(__always)
  mutating func processMono(_ x: Double) -> Double {
    if isBypass { return x }
    let out = b0 * x + z1L
    z1L = b1 * x - a1 * out + z2L
    z2L = b2 * x - a2 * out
    return out
  }
}

// MARK: - Warm Damped Stereo Room Ambience (Zero-allocation preallocated rings)

private final class DvaStereoAmbience {
  private var bufL0: [Float]; private var idxL0 = 0; private var lpL0: Float = 0
  private var bufL1: [Float]; private var idxL1 = 0; private var lpL1: Float = 0
  private var bufL2: [Float]; private var idxL2 = 0; private var lpL2: Float = 0
  private var bufL3: [Float]; private var idxL3 = 0; private var lpL3: Float = 0

  private var bufR0: [Float]; private var idxR0 = 0; private var lpR0: Float = 0
  private var bufR1: [Float]; private var idxR1 = 0; private var lpR1: Float = 0
  private var bufR2: [Float]; private var idxR2 = 0; private var lpR2: Float = 0
  private var bufR3: [Float]; private var idxR3 = 0; private var lpR3: Float = 0

  init(sampleRate: Double = 48000.0) {
    let scale = max(0.5, min(2.0, sampleRate / 48000.0))
    func len(_ base: Int) -> Int { max(64, Int((Double(base) * scale).rounded())) }
    bufL0 = [Float](repeating: 0, count: len(941))
    bufL1 = [Float](repeating: 0, count: len(1217))
    bufL2 = [Float](repeating: 0, count: len(1511))
    bufL3 = [Float](repeating: 0, count: len(1847))

    bufR0 = [Float](repeating: 0, count: len(997))
    bufR1 = [Float](repeating: 0, count: len(1279))
    bufR2 = [Float](repeating: 0, count: len(1579))
    bufR3 = [Float](repeating: 0, count: len(1913))
  }

  func reset() {
    for i in 0..<bufL0.count { bufL0[i] = 0 }
    for i in 0..<bufL1.count { bufL1[i] = 0 }
    for i in 0..<bufL2.count { bufL2[i] = 0 }
    for i in 0..<bufL3.count { bufL3[i] = 0 }
    for i in 0..<bufR0.count { bufR0[i] = 0 }
    for i in 0..<bufR1.count { bufR1[i] = 0 }
    for i in 0..<bufR2.count { bufR2[i] = 0 }
    for i in 0..<bufR3.count { bufR3[i] = 0 }
    lpL0 = 0; lpL1 = 0; lpL2 = 0; lpL3 = 0
    lpR0 = 0; lpR1 = 0; lpR2 = 0; lpR3 = 0
  }

  @inline(__always)
  func processSample(l: Float, r: Float, amount: Float) -> (Float, Float) {
    let fb: Float = 0.42 + 0.25 * amount
    let damp: Float = 0.42
    let invDamp: Float = 1.0 - damp
    let inL = l * 0.65 + r * 0.35
    let inR = r * 0.65 + l * 0.35

    let dL0 = bufL0[idxL0]; lpL0 = dL0 * invDamp + lpL0 * damp; bufL0[idxL0] = inL + lpL0 * fb; idxL0 += 1; if idxL0 >= bufL0.count { idxL0 = 0 }
    let dL1 = bufL1[idxL1]; lpL1 = dL1 * invDamp + lpL1 * damp; bufL1[idxL1] = inL + lpL1 * fb; idxL1 += 1; if idxL1 >= bufL1.count { idxL1 = 0 }
    let dL2 = bufL2[idxL2]; lpL2 = dL2 * invDamp + lpL2 * damp; bufL2[idxL2] = inL + lpL2 * fb; idxL2 += 1; if idxL2 >= bufL2.count { idxL2 = 0 }
    let dL3 = bufL3[idxL3]; lpL3 = dL3 * invDamp + lpL3 * damp; bufL3[idxL3] = inL + lpL3 * fb; idxL3 += 1; if idxL3 >= bufL3.count { idxL3 = 0 }

    let dR0 = bufR0[idxR0]; lpR0 = dR0 * invDamp + lpR0 * damp; bufR0[idxR0] = inR + lpR0 * fb; idxR0 += 1; if idxR0 >= bufR0.count { idxR0 = 0 }
    let dR1 = bufR1[idxR1]; lpR1 = dR1 * invDamp + lpR1 * damp; bufR1[idxR1] = inR + lpR1 * fb; idxR1 += 1; if idxR1 >= bufR1.count { idxR1 = 0 }
    let dR2 = bufR2[idxR2]; lpR2 = dR2 * invDamp + lpR2 * damp; bufR2[idxR2] = inR + lpR2 * fb; idxR2 += 1; if idxR2 >= bufR2.count { idxR2 = 0 }
    let dR3 = bufR3[idxR3]; lpR3 = dR3 * invDamp + lpR3 * damp; bufR3[idxR3] = inR + lpR3 * fb; idxR3 += 1; if idxR3 >= bufR3.count { idxR3 = 0 }

    let wetL = (dL0 + dL1 + dL2 + dL3) * 0.25
    let wetR = (dR0 + dR1 + dR2 + dR3) * 0.25
    let wetMix = min(0.24, amount * 0.22)
    return (l + wetL * wetMix, r + wetR * wetMix)
  }
}

// MARK: - Core DSP Processor + On-Device AI Auto-Balance

internal final class DvaAudioDspCore: @unchecked Sendable {
  private static let eqFreqs: [Double] = [86.0, 160.0, 280.0, 500.0, 900.0, 1800.0, 3500.0, 7000.0, 14000.0]

  private let configLock = NSLock()
  private var sharedParams = DvaAudioDspParams()
  private var sharedRoute: DvaAudioOutputRoute = .speaker
  private var sharedConfigVersion: UInt64 = 1

  private let telemetryLock = NSLock()
  private var telemetry = DvaAudioTelemetry()
  private var telemetryActiveModesMask: UInt8 = 0

  // Audio-thread-only state (never touched outside render thread)
  private var sampleRate: Double = 48000.0
  private var appliedConfigVersion: UInt64 = 0
  private var activeParams = DvaAudioDspParams()
  private var activeRoute: DvaAudioOutputRoute = .speaker
  private var wetMix: Double = 0.0
  private var wetMixStep: Double = 1.0 / (48000.0 * 0.12)

  // Filters
  private var safetyHp = DvaBiquad()
  private var bassShelf = DvaBiquad()
  private var bassHarmonicBp = DvaBiquad()
  private var clarityDemud = DvaBiquad()
  private var clarityPresence = DvaBiquad()
  private var clarityAir = DvaBiquad()
  private var eq0 = DvaBiquad(); private var eq1 = DvaBiquad(); private var eq2 = DvaBiquad()
  private var eq3 = DvaBiquad(); private var eq4 = DvaBiquad(); private var eq5 = DvaBiquad()
  private var eq6 = DvaBiquad(); private var eq7 = DvaBiquad(); private var eq8 = DvaBiquad()
  private var ambience = DvaStereoAmbience(sampleRate: 48000.0)

  // Side high-pass 1-pole state (keeps bass mono/punchy while widening mids/highs)
  private var sideLpState: Double = 0.0
  private var clarityHpStateL: Double = 0.0
  private var clarityHpStateR: Double = 0.0

  // Dynamics & True-Peak Limiter state
  private var compEnv: Double = 0.0
  private var limiterGain: Double = 1.0

  // On-device AI scene & multi-mode analysis state (zero-alloc crossover + syllable/stereo tracker)
  private var aiLp180: Double = 0.0
  private var aiLp280: Double = 0.0
  private var aiLp550: Double = 0.0
  private var aiLp3600: Double = 0.0
  private var aiVocalEnvFast: Double = 0.0
  private var aiVocalEnvSlow: Double = 0.0
  private var aiVocalPeak: Double = 0.0
  private var aiTotalPeak: Double = 0.0
  private var aiSumSub: Double = 0.0
  private var aiSumLowMid: Double = 0.0
  private var aiSumVocal: Double = 0.0
  private var aiSumVocalCore: Double = 0.0
  private var aiSumHigh: Double = 0.0
  private var aiSumTotal: Double = 0.0
  private var aiSumSide: Double = 0.0
  private var aiSumVocalMod: Double = 0.0
  private var aiSampleCounter: Int = 0
  private var aiWeightDialogue: Double = 0.0
  private var aiWeightReverb: Double = 0.0
  private var aiWeightBass: Double = 0.0
  private var aiWeightLoudness: Double = 0.0
  private var aiWeightBalanced: Double = 0.0
  private var aiCurrentScene: String = "balanced"
  private var aiLastAppliedTick: Int = 0
  private var aiTelemetryTick: Int = 0
  private var lastEffectiveGainDb: Double = 0.0

  // Effective live macro values (user base + smooth AI adaptive delta + voice-priority ducking)
  private var effClarity: Float = 0
  private var effAmbience: Float = 0
  private var effSurround: Float = 0
  private var effDynamic: Float = 0
  private var effBass: Float = 0
  private var effExtraLoudnessDb: Double = 0.0

  private static func activeModesList(from mask: UInt8) -> [String] {
    if mask == 0 { return [] }
    var out: [String] = []
    out.reserveCapacity(5)
    if (mask & DvaAudioAiModeBit.dialogue) != 0 { out.append("dialogue") }
    if (mask & DvaAudioAiModeBit.reverb) != 0 { out.append("reverb") }
    if (mask & DvaAudioAiModeBit.bass) != 0 { out.append("bass") }
    if (mask & DvaAudioAiModeBit.loudness) != 0 { out.append("loudness") }
    if (mask & DvaAudioAiModeBit.balanced) != 0 { out.append("balanced") }
    return out
  }

  func updateConfig(_ params: DvaAudioDspParams, route: DvaAudioOutputRoute) {
    var changed = false
    configLock.lock()
    if sharedParams != params || sharedRoute != route {
      sharedParams = params
      sharedRoute = route
      sharedConfigVersion &+= 1
      changed = true
    }
    configLock.unlock()

    if changed {
      telemetryLock.lock()
      telemetry.route = route.rawValue
      if !params.enabled || !params.aiEnabled || params.aiModesMask == 0 {
        telemetry.aiScene = "balanced"
        telemetryActiveModesMask = 0
        if !params.enabled {
          telemetry.gainBoostDb = 0.0
        }
      } else if !params.aiAuto {
        telemetryActiveModesMask = params.aiModesMask
        if (params.aiModesMask & DvaAudioAiModeBit.dialogue) != 0 && params.subtitleSpeaking {
          telemetry.aiScene = "dialogue"
        }
      } else {
        telemetryActiveModesMask &= params.aiModesMask
        if params.subtitleSpeaking && (params.aiModesMask & DvaAudioAiModeBit.dialogue) != 0 {
          telemetryActiveModesMask |= DvaAudioAiModeBit.dialogue
          telemetry.aiScene = "dialogue"
        }
      }
      telemetryLock.unlock()
    }
  }

  func updateRoute(_ route: DvaAudioOutputRoute) {
    var changed = false
    configLock.lock()
    if sharedRoute != route {
      sharedRoute = route
      sharedConfigVersion &+= 1
      changed = true
    }
    configLock.unlock()

    if changed {
      telemetryLock.lock()
      telemetry.route = route.rawValue
      telemetryLock.unlock()
    }
  }

  func setTelemetryMode(_ mode: String, active: Bool) {
    telemetryLock.lock()
    telemetry.engineMode = mode
    telemetry.active = active
    if !active && mode == "bypass" {
      telemetry.aiScene = "balanced"
      telemetry.gainBoostDb = 0.0
      telemetryActiveModesMask = 0
    }
    telemetryLock.unlock()
  }

  func snapshotTelemetry() -> DvaAudioTelemetry {
    telemetryLock.lock()
    var snap = telemetry
    let mask = telemetryActiveModesMask
    telemetryLock.unlock()
    snap.aiActiveModes = Self.activeModesList(from: mask)
    return snap
  }

  func prepare(sampleRate newRate: Double) {
    let clamped = max(8000.0, min(192000.0, newRate.isFinite ? newRate : 48000.0))
    if abs(clamped - sampleRate) > 1.0 {
      sampleRate = clamped
      ambience = DvaStereoAmbience(sampleRate: clamped)
    }
    wetMixStep = 1.0 / max(256.0, clamped * 0.12)
    resetStates()
    appliedConfigVersion = 0
  }

  func resetStates() {
    safetyHp.resetState()
    bassShelf.resetState()
    bassHarmonicBp.resetState()
    clarityDemud.resetState()
    clarityPresence.resetState()
    clarityAir.resetState()
    eq0.resetState(); eq1.resetState(); eq2.resetState()
    eq3.resetState(); eq4.resetState(); eq5.resetState()
    eq6.resetState(); eq7.resetState(); eq8.resetState()
    ambience.reset()
    sideLpState = 0
    clarityHpStateL = 0
    clarityHpStateR = 0
    compEnv = 0
    limiterGain = 1.0
    aiLp180 = 0; aiLp280 = 0; aiLp550 = 0; aiLp3600 = 0
    aiVocalEnvFast = 0; aiVocalEnvSlow = 0; aiVocalPeak = 0; aiTotalPeak = 0
    aiSumSub = 0; aiSumLowMid = 0; aiSumVocal = 0; aiSumVocalCore = 0
    aiSumHigh = 0; aiSumTotal = 0; aiSumSide = 0; aiSumVocalMod = 0
    aiSampleCounter = 0
    aiWeightDialogue = 0; aiWeightReverb = 0; aiWeightBass = 0
    aiWeightLoudness = 0; aiWeightBalanced = 0
    aiCurrentScene = "balanced"
    aiLastAppliedTick = 0
    aiTelemetryTick = 0
    effExtraLoudnessDb = 0
  }

  @inline(__always)
  private func clamp01(_ v: Double) -> Double {
    return v < 0.0 ? 0.0 : (v > 1.0 ? 1.0 : v)
  }

  private func enforceModeConstraintsOnWeights() {
    guard activeParams.aiEnabled && activeParams.aiModesMask != 0 else {
      aiWeightDialogue = 0.0
      aiWeightReverb = 0.0
      aiWeightBass = 0.0
      aiWeightLoudness = 0.0
      aiWeightBalanced = 0.0
      aiCurrentScene = "balanced"
      return
    }
    let mask = activeParams.aiModesMask
    let isManual = !activeParams.aiAuto
    if (mask & DvaAudioAiModeBit.dialogue) == 0 {
      aiWeightDialogue = 0.0
    } else if isManual && aiWeightDialogue < 0.35 {
      aiWeightDialogue = 0.38
    }
    if (mask & DvaAudioAiModeBit.reverb) == 0 {
      aiWeightReverb = 0.0
    } else if isManual && aiWeightReverb < 0.35 {
      aiWeightReverb = 0.38
    }
    if (mask & DvaAudioAiModeBit.bass) == 0 {
      aiWeightBass = 0.0
    } else if isManual && aiWeightBass < 0.35 {
      aiWeightBass = 0.38
    }
    if (mask & DvaAudioAiModeBit.loudness) == 0 {
      aiWeightLoudness = 0.0
    } else if isManual && aiWeightLoudness < 0.35 {
      aiWeightLoudness = 0.38
    }
    if (mask & DvaAudioAiModeBit.balanced) == 0 {
      aiWeightBalanced = 0.0
    } else if isManual && aiWeightBalanced < 0.35 {
      aiWeightBalanced = 0.38
    }
  }

  private func rebuildFilters() {
    let p = activeParams
    let isSpeaker = (activeRoute == .speaker)

    let aiScale: Double
    if !p.aiEnabled || p.aiModesMask == 0 {
      aiScale = 0.0
    } else {
      switch p.aiStrength {
      case 0: aiScale = 0.45
      case 2: aiScale = 1.18
      default: aiScale = 0.80
      }
    }

    let dialogueEnabled = p.aiEnabled && ((p.aiModesMask & DvaAudioAiModeBit.dialogue) != 0)
    let voicePriorityActive = dialogueEnabled && (aiWeightDialogue > 0.15)
    let wD = voicePriorityActive ? aiWeightDialogue : 0.0
    let wR = p.aiEnabled ? aiWeightReverb : 0.0
    let wB = p.aiEnabled ? aiWeightBass : 0.0
    let wL = p.aiEnabled ? aiWeightLoudness : 0.0
    let wBal = p.aiEnabled ? aiWeightBalanced : 0.0

    // Strict Voice Priority Ducking: never let reverb/ambience or heavy sub-bass smear dialogue
    let reverbDuck = voicePriorityActive ? max(0.32, 1.0 - 0.58 * wD) : 1.0
    let bassSpeechDuck = voicePriorityActive ? max(0.52, 1.0 - 0.38 * wD) : 1.0

    // Smooth AI adaptive deltas blended onto user base sliders
    let dClarity = Float((wD * 24.0 + wL * 11.0 + wBal * 6.0 + wB * 4.0) * aiScale)
    let dAmbience = Float((wR * 22.0 + wBal * 4.0) * aiScale)
    let dSurround = Float((wR * 18.0 + wB * 8.0 + wBal * 6.0 - wD * 10.0) * aiScale)
    let dDynamic = Float((wL * 26.0 + wD * 14.0 + wB * 10.0 + wBal * 6.0) * aiScale)
    let dBass = Float((wB * 22.0 + wL * 6.0 + wBal * 4.0) * aiScale)

    let surroundFocusScale = voicePriorityActive ? (1.0 - 0.16 * wD) : 1.0
    effClarity = max(0, min(100, p.clarity + dClarity))
    effAmbience = max(0, min(100, (p.ambience + dAmbience) * Float(reverbDuck)))
    effSurround = max(0, min(100, (p.surround + dSurround) * Float(surroundFocusScale)))
    effDynamic = max(0, min(100, p.dynamicBoost + dDynamic))
    effBass = max(0, min(100, (p.bassBoost + dBass) * Float(bassSpeechDuck)))
    effExtraLoudnessDb = (p.aiEnabled && ((p.aiModesMask & DvaAudioAiModeBit.loudness) != 0))
      ? (wL * (isSpeaker ? 3.2 : 2.6) * aiScale)
      : 0.0

    // Output-aware protective high-pass
    safetyHp.setHighPass(freq: isSpeaker ? 56.0 : 24.0, q: 0.72, sampleRate: sampleRate)

    // Bass Boost shelf + psychoacoustic harmonic bandpass (scaled down cleanly during active speech)
    let bassNorm = Double(effBass) / 100.0
    let bassShelfDb = bassNorm * (isSpeaker ? 6.2 : 8.8)
    let bassShelfFreq = isSpeaker ? 115.0 : 88.0
    bassShelf.setLowShelf(freq: bassShelfFreq, slope: 0.82, gainDb: bassShelfDb, sampleRate: sampleRate)
    bassHarmonicBp.setBandPass(freq: isSpeaker ? 95.0 : 72.0, q: 1.05, sampleRate: sampleRate)

    // Clarity chain (de-mud 290Hz + vocal presence + air shelf, prioritized when dialogue is active)
    let clarNorm = Double(effClarity) / 100.0
    let voiceDemudExtra = voicePriorityActive ? (wD * 1.1 * aiScale) : 0.0
    let voicePresenceExtra = voicePriorityActive ? (wD * 1.2 * aiScale) : 0.0
    clarityDemud.setPeaking(freq: 290.0, q: 1.25, gainDb: -(clarNorm * 2.4 + voiceDemudExtra), sampleRate: sampleRate)
    clarityPresence.setPeaking(freq: 3300.0, q: 1.1, gainDb: clarNorm * 5.2 + voicePresenceExtra, sampleRate: sampleRate)
    clarityAir.setHighShelf(freq: 8200.0, slope: 0.85, gainDb: clarNorm * 4.4 + (wR * 0.6 * aiScale), sampleRate: sampleRate)

    // 9-band EQ with smooth multi-mode AI tonal micro-contour
    let aiEqDeltas: [Double] = [
      (wB * 2.0 + wBal * 0.3) * aiScale,                                     // 86 Hz
      (wB * 1.6 + wL * 0.6 + wBal * 0.3) * aiScale,                          // 160 Hz
      (wD * 1.2 + wR * 0.4 + wBal * 0.3 - wB * 0.4) * aiScale,               // 280 Hz warm chest
      (-wB * 0.7 - wR * 0.3 + wBal * 0.2) * aiScale,                         // 500 Hz anti-boxy
      (wD * 0.7 + wBal * 0.3) * aiScale,                                     // 900 Hz
      (wD * 1.5 + wL * 0.5 + wBal * 0.4) * aiScale,                          // 1.8 kHz vocal presence
      (wD * 2.4 + wL * 1.0 + wBal * 0.5 + wB * 0.4) * aiScale,               // 3.5 kHz vocal clarity
      (wR * 1.2 + wB * 0.8 + wL * 0.7 + wBal * 0.4) * aiScale,               // 7 kHz air
      (wR * 1.0 + wB * 0.8 + wL * 0.5 + wBal * 0.3) * aiScale                // 14 kHz crisp
    ]

    func clampEq(_ idx: Int) -> Double {
      let base = Double(p.eqBand(idx))
      var combined = base + aiEqDeltas[idx]
      if voicePriorityActive && (idx == 0 || idx == 1) && combined > 0.0 {
        // Moderate ducking on positive 86Hz-160Hz boost during active speech
        combined *= bassSpeechDuck
      }
      if isSpeaker && idx == 0 && combined > 5.0 {
        combined = 5.0 + (combined - 5.0) * 0.45
      }
      return max(-12.0, min(12.0, combined))
    }

    eq0.setPeaking(freq: Self.eqFreqs[0], q: 1.35, gainDb: clampEq(0), sampleRate: sampleRate)
    eq1.setPeaking(freq: Self.eqFreqs[1], q: 1.40, gainDb: clampEq(1), sampleRate: sampleRate)
    eq2.setPeaking(freq: Self.eqFreqs[2], q: 1.40, gainDb: clampEq(2), sampleRate: sampleRate)
    eq3.setPeaking(freq: Self.eqFreqs[3], q: 1.40, gainDb: clampEq(3), sampleRate: sampleRate)
    eq4.setPeaking(freq: Self.eqFreqs[4], q: 1.40, gainDb: clampEq(4), sampleRate: sampleRate)
    eq5.setPeaking(freq: Self.eqFreqs[5], q: 1.40, gainDb: clampEq(5), sampleRate: sampleRate)
    eq6.setPeaking(freq: Self.eqFreqs[6], q: 1.40, gainDb: clampEq(6), sampleRate: sampleRate)
    eq7.setPeaking(freq: Self.eqFreqs[7], q: 1.40, gainDb: clampEq(7), sampleRate: sampleRate)
    eq8.setPeaking(freq: Self.eqFreqs[8], q: 1.35, gainDb: clampEq(8), sampleRate: sampleRate)
  }

  private func updateAiWindow() {
    let n = Double(max(1, aiSampleCounter))
    let rmsTotal = sqrt(aiSumTotal / n)
    let rmsDb = 20.0 * log10(max(1e-6, rmsTotal))
    let peakLevelDb = 20.0 * log10(max(1e-6, aiTotalPeak))

    let eSub = aiSumSub / n
    let eLowMid = aiSumLowMid / n
    let eVocal280 = aiSumVocal / n
    let eVocalCore = aiSumVocalCore / n
    let eHigh = aiSumHigh / n
    let eTotal = max(1e-10, aiSumTotal / n)
    let eSide = aiSumSide / n
    let eSum = max(1e-10, eSub + eLowMid + eVocalCore + eHigh)

    let bassRatio = eSub / eSum
    let warmthRatio = eLowMid / eSum
    let vocalBandRatio = min(1.0, eVocal280 / eTotal)
    let vocalRms = sqrt(max(0.0, eVocal280))
    let vocalCrest = aiVocalPeak / max(1e-5, vocalRms)
    let vocalModRatio = (aiSumVocalMod / n) / max(1e-5, vocalRms)
    let totalCrest = aiTotalPeak / max(1e-5, rmsTotal)
    let stereoWidthRatio = min(1.0, eSide / max(1e-10, eTotal + eSide))

    aiSumSub = 0; aiSumLowMid = 0; aiSumVocal = 0; aiSumVocalCore = 0
    aiSumHigh = 0; aiSumTotal = 0; aiSumSide = 0; aiSumVocalMod = 0
    aiVocalPeak = 0; aiTotalPeak = 0
    aiSampleCounter = 0

    let mask = activeParams.aiEnabled ? activeParams.aiModesMask : 0
    let isManual = !activeParams.aiAuto

    if !activeParams.aiEnabled || mask == 0 {
      aiWeightDialogue = 0.0
      aiWeightReverb = 0.0
      aiWeightBass = 0.0
      aiWeightLoudness = 0.0
      aiWeightBalanced = 0.0
      aiCurrentScene = "balanced"
    } else if rmsDb > -50.0 {
      // 1. Dialogue target: 280Hz-3.6kHz vocal band + syllable modulation/crest + center focus + subtitle boost
      let vocalScore = clamp01((vocalBandRatio - 0.34) / 0.34)
      let syllableScore = clamp01((vocalModRatio - 0.15) / 0.36) * 0.62
        + clamp01((vocalCrest - 2.1) / 2.6) * 0.38
      let centerBonus = (stereoWidthRatio < 0.28) ? 1.0 : max(0.45, 1.0 - (stereoWidthRatio - 0.28) * 1.6)
      let subPenalty = (bassRatio > 0.34) ? max(0.25, 1.0 - (bassRatio - 0.34) * 2.5) : 1.0
      let acousticDialogue = clamp01(vocalScore * (0.58 + 0.42 * syllableScore) * centerBonus * subPenalty)
      let subtitleFloor = activeParams.subtitleSpeaking ? (0.56 + 0.34 * vocalScore) : 0.0
      let sceneDialogue = clamp01(max(acousticDialogue, subtitleFloor))

      // 2. Reverb/Ambience target: wide stereo score moments + low-mid/music warmth
      let widthScore = clamp01((stereoWidthRatio - 0.08) / 0.24)
      let warmthScore = clamp01((warmthRatio - 0.14) / 0.24)
      let sceneReverb = clamp01(widthScore * 0.65 + warmthScore * 0.35)

      // 3. Bass/Action target: sub/low-mid (<180Hz) + high-energy peaks
      let subScore = clamp01((bassRatio - 0.16) / 0.26)
      let peakScore = clamp01((peakLevelDb + 24.0) / 18.0) * max(0.35, clamp01((totalCrest - 1.8) / 3.0))
      let energyGate = max(0.15, clamp01((rmsDb + 38.0) / 18.0))
      let subDominanceBonus = (bassRatio > 0.28) ? (bassRatio - 0.28) * 1.4 : 0.0
      let sceneBass = clamp01((subScore * 0.72 + peakScore * 0.28) * energyGate + subDominanceBonus)

      // 4. Loudness target: quiet RMS passages (-50 dB < rmsDb < -18 dB) needing upward makeup
      let sceneLoudness: Double = (rmsDb < -18.0) ? clamp01((-18.0 - rmsDb) / 16.0) : 0.0

      // 5. Balanced target: full-spectrum tonal balancing & smooth scene bridging
      let dominance = max(sceneDialogue, max(sceneBass, sceneLoudness))
      let fullSpec = max(0.20, clamp01(1.0 - abs(vocalBandRatio - 0.45) * 1.4))
        * max(0.25, clamp01(1.0 - abs(bassRatio - 0.20) * 2.0))
      let sceneBalanced: Double
      if dominance > 0.72 {
        sceneBalanced = clamp01((0.88 - dominance) / 0.30) * 0.40
      } else {
        sceneBalanced = clamp01(0.45 + fullSpec * 0.40 - dominance * 0.25)
      }

      // Smooth per-mode envelope updates (strictly 0.0 if unticked; >= 0.35 baseline + modulation if manual)
      if (mask & DvaAudioAiModeBit.dialogue) != 0 {
        let targetD = isManual ? (0.38 + 0.62 * sceneDialogue) : sceneDialogue
        let alphaD = (targetD > aiWeightDialogue) ? (activeParams.subtitleSpeaking ? 0.24 : 0.18) : 0.045
        aiWeightDialogue += (targetD - aiWeightDialogue) * alphaD
        aiWeightDialogue = isManual ? max(0.35, min(1.0, aiWeightDialogue)) : clamp01(aiWeightDialogue)
      } else {
        aiWeightDialogue = 0.0
      }

      if (mask & DvaAudioAiModeBit.reverb) != 0 {
        let targetR = isManual ? (0.38 + 0.62 * sceneReverb) : sceneReverb
        let alphaR = 0.065
        aiWeightReverb += (targetR - aiWeightReverb) * alphaR
        aiWeightReverb = isManual ? max(0.35, min(1.0, aiWeightReverb)) : clamp01(aiWeightReverb)
      } else {
        aiWeightReverb = 0.0
      }

      if (mask & DvaAudioAiModeBit.bass) != 0 {
        let targetB = isManual ? (0.38 + 0.62 * sceneBass) : sceneBass
        let alphaB = (targetB > aiWeightBass) ? 0.12 : 0.055
        aiWeightBass += (targetB - aiWeightBass) * alphaB
        aiWeightBass = isManual ? max(0.35, min(1.0, aiWeightBass)) : clamp01(aiWeightBass)
      } else {
        aiWeightBass = 0.0
      }

      if (mask & DvaAudioAiModeBit.loudness) != 0 {
        let targetL = isManual ? (0.38 + 0.62 * sceneLoudness) : sceneLoudness
        let alphaL = (targetL > aiWeightLoudness) ? 0.07 : 0.045
        aiWeightLoudness += (targetL - aiWeightLoudness) * alphaL
        aiWeightLoudness = isManual ? max(0.35, min(1.0, aiWeightLoudness)) : clamp01(aiWeightLoudness)
      } else {
        aiWeightLoudness = 0.0
      }

      if (mask & DvaAudioAiModeBit.balanced) != 0 {
        let targetBal = isManual ? (0.38 + 0.62 * sceneBalanced) : sceneBalanced
        let alphaBal = 0.065
        aiWeightBalanced += (targetBal - aiWeightBalanced) * alphaBal
        aiWeightBalanced = isManual ? max(0.35, min(1.0, aiWeightBalanced)) : clamp01(aiWeightBalanced)
      } else {
        aiWeightBalanced = 0.0
      }
    } else {
      // Near-silence gap (<= -50 dB): freeze auto scene weights so noise floor is never pumped,
      // while strictly keeping disabled modes at 0.0 and manual modes at >= 0.35.
      enforceModeConstraintsOnWeights()
    }

    // Update primary scene label (strictly prioritizing dialogue when aiWeightDialogue > 0.35)
    if !activeParams.aiEnabled || mask == 0 {
      aiCurrentScene = "balanced"
    } else if (mask & DvaAudioAiModeBit.dialogue) != 0 && aiWeightDialogue > 0.35 {
      aiCurrentScene = "dialogue"
    } else if (mask & DvaAudioAiModeBit.loudness) != 0 && aiWeightLoudness > 0.48 && aiWeightLoudness >= aiWeightBass {
      aiCurrentScene = "quiet"
    } else if (mask & DvaAudioAiModeBit.bass) != 0 && aiWeightBass > 0.38 {
      aiCurrentScene = "action"
    } else if (mask & DvaAudioAiModeBit.reverb) != 0 && aiWeightReverb > 0.45 && aiWeightBass > 0.25 {
      aiCurrentScene = "action"
    } else {
      aiCurrentScene = "balanced"
    }

    // Compute multi-mode simultaneous bitmask (zero heap allocation on audio thread)
    var activeMask: UInt8 = 0
    if activeParams.aiEnabled && mask != 0 {
      if isManual {
        if (mask & DvaAudioAiModeBit.dialogue) != 0 && aiWeightDialogue >= 0.18 { activeMask |= DvaAudioAiModeBit.dialogue }
        if (mask & DvaAudioAiModeBit.reverb) != 0 && aiWeightReverb >= 0.18 { activeMask |= DvaAudioAiModeBit.reverb }
        if (mask & DvaAudioAiModeBit.bass) != 0 && aiWeightBass >= 0.18 { activeMask |= DvaAudioAiModeBit.bass }
        if (mask & DvaAudioAiModeBit.loudness) != 0 && aiWeightLoudness >= 0.18 { activeMask |= DvaAudioAiModeBit.loudness }
        if (mask & DvaAudioAiModeBit.balanced) != 0 && aiWeightBalanced >= 0.18 { activeMask |= DvaAudioAiModeBit.balanced }
      } else {
        if (mask & DvaAudioAiModeBit.dialogue) != 0 && aiWeightDialogue > 0.20 { activeMask |= DvaAudioAiModeBit.dialogue }
        if (mask & DvaAudioAiModeBit.reverb) != 0 && aiWeightReverb > 0.20 { activeMask |= DvaAudioAiModeBit.reverb }
        if (mask & DvaAudioAiModeBit.bass) != 0 && aiWeightBass > 0.22 { activeMask |= DvaAudioAiModeBit.bass }
        if (mask & DvaAudioAiModeBit.loudness) != 0 && aiWeightLoudness > 0.22 { activeMask |= DvaAudioAiModeBit.loudness }
        if (mask & DvaAudioAiModeBit.balanced) != 0 && aiWeightBalanced > 0.20 { activeMask |= DvaAudioAiModeBit.balanced }
      }
    }

    aiLastAppliedTick += 1
    if activeParams.aiEnabled && aiLastAppliedTick >= 4 {
      aiLastAppliedTick = 0
      rebuildFilters()
    }

    aiTelemetryTick += 1
    if aiTelemetryTick >= 6 {
      aiTelemetryTick = 0
      if telemetryLock.try() {
        telemetry.aiScene = (activeParams.aiEnabled && mask != 0) ? aiCurrentScene : "balanced"
        telemetry.route = activeRoute.rawValue
        telemetry.gainBoostDb = (lastEffectiveGainDb * 10.0).rounded() / 10.0
        telemetryActiveModesMask = activeMask
        telemetryLock.unlock()
      }
    }
  }

  func processBuffers(
    left: UnsafeMutablePointer<Float>,
    right: UnsafeMutablePointer<Float>?,
    frameCount: Int,
    interleavedStereo: Bool = false
  ) {
    guard frameCount > 0 else { return }

    // Non-blocking parameter sync from UI thread
    if configLock.try() {
      let ver = sharedConfigVersion
      if ver != appliedConfigVersion {
        let wasEnabled = activeParams.enabled
        activeParams = sharedParams
        activeRoute = sharedRoute
        appliedConfigVersion = ver
        configLock.unlock()
        if activeParams.enabled {
          if !wasEnabled && wetMix <= 0.0001 {
            resetStates()
          }
          enforceModeConstraintsOnWeights()
          rebuildFilters()
          aiTelemetryTick = 5
        }
      } else {
        configLock.unlock()
      }
    }

    let targetWet: Double = activeParams.enabled ? 1.0 : 0.0
    if !activeParams.enabled && wetMix <= 0.0001 {
      wetMix = 0.0
      return
    }

    let isSpeaker = (activeRoute == .speaker)
    let sr = sampleRate
    let a180 = 1.0 - exp(-2.0 * Double.pi * 180.0 / sr)
    let a280 = 1.0 - exp(-2.0 * Double.pi * 280.0 / sr)
    let a550 = 1.0 - exp(-2.0 * Double.pi * 550.0 / sr)
    let a3600 = 1.0 - exp(-2.0 * Double.pi * 3600.0 / sr)
    let aVocalFast = 1.0 - exp(-1.0 / (0.012 * sr))
    let aVocalSlow = 1.0 - exp(-1.0 / (0.280 * sr))
    let aSideHp = 1.0 - exp(-2.0 * Double.pi * 145.0 / sr)
    let aClarHp = 1.0 - exp(-2.0 * Double.pi * 2800.0 / sr)

    let bassHarmDrive = (Double(effBass) / 100.0) * (isSpeaker ? 0.34 : 0.18)
    let clarSparkle = (Double(effClarity) / 100.0) * 0.14
    let surroundWidth = 1.0 + (Double(effSurround) / 100.0) * (isSpeaker ? 0.42 : 0.78)
    let ambAmount = effAmbience / 100.0

    // TikTok-style Dynamic Boost + AI upward loudness leveling + brickwall true-peak limiter
    let dynNorm = Double(effDynamic) / 100.0
    let compThresholdDb = -12.0 - dynNorm * 14.0      // -12 dB down to -26 dB
    let compRatio = 1.0 + dynNorm * 3.1               // 1:1 up to 4.1:1
    let makeupDb = dynNorm * (isSpeaker ? 6.8 : 6.0) + effExtraLoudnessDb
    let makeupLin = pow(10.0, makeupDb / 20.0)
    let applyDynamics = dynNorm > 0.01 || effExtraLoudnessDb > 0.05
    let compAtt = 1.0 - exp(-1.0 / (0.007 * sr))
    let compRel = 1.0 - exp(-1.0 / (0.140 * sr))
    let limAtt = 1.0 - exp(-1.0 / (0.0003 * sr))
    let limRel = 1.0 - exp(-1.0 / (0.055 * sr))
    let ceiling = 0.945

    var avgMakeupDbAcc = 0.0

    for i in 0..<frameCount {
      var sL: Double
      var sR: Double
      if interleavedStereo {
        sL = Double(left[i * 2])
        sR = Double(left[i * 2 + 1])
      } else {
        sL = Double(left[i])
        sR = right != nil ? Double(right![i]) : sL
      }
      let dryL = sL
      let dryR = sR

      // 0. On-device AI spectral, syllable & stereo observation on raw input
      let mono = 0.5 * (sL + sR)
      let sideRaw = 0.5 * (sL - sR)
      aiLp180 += (mono - aiLp180) * a180
      aiLp280 += (mono - aiLp280) * a280
      aiLp550 += (mono - aiLp550) * a550
      aiLp3600 += (mono - aiLp3600) * a3600
      let bSub = aiLp180
      let bLowMid = aiLp550 - aiLp180
      let bVocalBand = aiLp3600 - aiLp280
      let bVocalCore = aiLp3600 - aiLp550
      let bHigh = mono - aiLp3600
      let absVocal = abs(bVocalBand)
      aiVocalEnvFast += (absVocal - aiVocalEnvFast) * aVocalFast
      aiVocalEnvSlow += (absVocal - aiVocalEnvSlow) * aVocalSlow
      if absVocal > aiVocalPeak { aiVocalPeak = absVocal }
      let absMono = abs(mono)
      if absMono > aiTotalPeak { aiTotalPeak = absMono }

      aiSumSub += bSub * bSub
      aiSumLowMid += bLowMid * bLowMid
      aiSumVocal += bVocalBand * bVocalBand
      aiSumVocalCore += bVocalCore * bVocalCore
      aiSumHigh += bHigh * bHigh
      aiSumTotal += mono * mono
      aiSumSide += sideRaw * sideRaw
      aiSumVocalMod += abs(aiVocalEnvFast - aiVocalEnvSlow)
      aiSampleCounter += 1
      if aiSampleCounter >= 1024 {
        updateAiWindow()
      }

      // 1. Protective speaker/headphone high-pass
      (sL, sR) = safetyHp.processStereo(sL, sR)

      // 2. Bass Boost + Psychoacoustic Harmonic Bass (makes small iPhone speaker sound deep & punchy)
      if bassHarmDrive > 0.005 {
        let lowMono = bassHarmonicBp.processMono(0.5 * (sL + sR))
        let sat = tanh(lowMono * 3.4) - lowMono * 0.55
        let harm = sat * bassHarmDrive
        sL += harm
        sR += harm
      }
      (sL, sR) = bassShelf.processStereo(sL, sR)

      // 3. Clarity (de-mud + presence + air + gentle harmonic sheen)
      (sL, sR) = clarityDemud.processStereo(sL, sR)
      (sL, sR) = clarityPresence.processStereo(sL, sR)
      (sL, sR) = clarityAir.processStereo(sL, sR)
      if clarSparkle > 0.005 {
        clarityHpStateL += (sL - clarityHpStateL) * aClarHp
        clarityHpStateR += (sR - clarityHpStateR) * aClarHp
        let hiL = sL - clarityHpStateL
        let hiR = sR - clarityHpStateR
        sL += tanh(hiL * 2.2) * clarSparkle
        sR += tanh(hiR * 2.2) * clarSparkle
      }

      // 4. 9-Band Parametric EQ
      (sL, sR) = eq0.processStereo(sL, sR)
      (sL, sR) = eq1.processStereo(sL, sR)
      (sL, sR) = eq2.processStereo(sL, sR)
      (sL, sR) = eq3.processStereo(sL, sR)
      (sL, sR) = eq4.processStereo(sL, sR)
      (sL, sR) = eq5.processStereo(sL, sR)
      (sL, sR) = eq6.processStereo(sL, sR)
      (sL, sR) = eq7.processStereo(sL, sR)
      (sL, sR) = eq8.processStereo(sL, sR)

      // 5. Surround Sound (Mid/Side stereo widener keeping sub-145Hz bass centered & tight)
      if surroundWidth > 1.005 {
        let mid = 0.5 * (sL + sR)
        let side = 0.5 * (sL - sR)
        sideLpState += (side - sideLpState) * aSideHp
        let sideHi = side - sideLpState
        let widenedSide = sideLpState + sideHi * surroundWidth
        sL = mid + widenedSide
        sR = mid - widenedSide
      }

      // 6. Ambience (warm stereo room reflections)
      if ambAmount > 0.01 {
        let (aL, aR) = ambience.processSample(l: Float(sL), r: Float(sR), amount: ambAmount)
        sL = Double(aL)
        sR = Double(aR)
      }

      // 7. Dynamic Boost (dense loudness maximizer + upward dialogue leveling + soft-knee compressor)
      if applyDynamics {
        let level = max(abs(sL), abs(sR))
        let coeff = level > compEnv ? compAtt : compRel
        compEnv += (level - compEnv) * coeff
        let envDb = 20.0 * log10(max(1e-6, compEnv))
        var grDb = 0.0
        let knee = 6.0
        let over = envDb - compThresholdDb
        if over > -knee * 0.5 {
          if over < knee * 0.5 {
            let x = over + knee * 0.5
            grDb = (1.0 / compRatio - 1.0) * (x * x) / (2.0 * knee)
          } else {
            grDb = (1.0 / compRatio - 1.0) * over
          }
        }
        let gainLin = pow(10.0, grDb / 20.0) * makeupLin
        sL *= gainLin
        sR *= gainLin
        avgMakeupDbAcc += (makeupDb + grDb)
      }

      // 8. Soft-saturation + Brickwall True-Peak Limiter (zero speaker distortion)
      let peak = max(abs(sL), abs(sR))
      let targetLim = peak > ceiling ? (ceiling / peak) : 1.0
      let lCoeff = targetLim < limiterGain ? limAtt : limRel
      limiterGain += (targetLim - limiterGain) * lCoeff
      sL *= limiterGain
      sR *= limiterGain

      if abs(sL) > 0.88 {
        sL = 0.88 * (sL >= 0 ? 1.0 : -1.0) + 0.095 * tanh((abs(sL) - 0.88) * 8.0) * (sL >= 0 ? 1.0 : -1.0)
      }
      if abs(sR) > 0.88 {
        sR = 0.88 * (sR >= 0 ? 1.0 : -1.0) + 0.095 * tanh((abs(sR) - 0.88) * 8.0) * (sR >= 0 ? 1.0 : -1.0)
      }

      if !sL.isFinite { sL = 0 }
      if !sR.isFinite { sR = 0 }

      if wetMix < targetWet {
        wetMix = min(1.0, wetMix + wetMixStep)
      } else if wetMix > targetWet {
        wetMix = max(0.0, wetMix - wetMixStep)
      }
      if wetMix < 0.9999 {
        sL = dryL + (sL - dryL) * wetMix
        sR = dryR + (sR - dryR) * wetMix
      }

      if interleavedStereo {
        left[i * 2] = Float(sL)
        left[i * 2 + 1] = Float(sR)
      } else {
        left[i] = Float(sL)
        if let rightPtr = right {
          rightPtr[i] = Float(sR)
        }
      }
    }

    if !activeParams.enabled && wetMix <= 0.0001 {
      wetMix = 0.0
      resetStates()
      lastEffectiveGainDb = 0.0
    } else if applyDynamics {
      lastEffectiveGainDb = avgMakeupDbAcc / Double(frameCount)
    } else {
      lastEffectiveGainDb = 0.0
    }
  }
}

// MARK: - MP4 MTAudioProcessingTap Callbacks (C-compatible, zero-leak Unmanaged lifecycle)

private final class DvaAudioTapContext: @unchecked Sendable {
  let dsp: DvaAudioDspCore
  var sampleRate: Double = 48000.0
  var isFloat32: Bool = true
  var isInterleaved: Bool = false
  var channelCount: Int = 2

  init(dsp: DvaAudioDspCore) {
    self.dsp = dsp
  }
}

private func dvaTapInit(
  tap: MTAudioProcessingTap,
  clientInfo: UnsafeMutableRawPointer?,
  tapStorageOut: UnsafeMutablePointer<UnsafeMutableRawPointer?>
) {
  tapStorageOut.pointee = clientInfo
}

private func dvaTapFinalize(tap: MTAudioProcessingTap) {
  let storage = MTAudioProcessingTapGetStorage(tap)
  Unmanaged<DvaAudioTapContext>.fromOpaque(storage).release()
}

private func dvaTapPrepare(
  tap: MTAudioProcessingTap,
  maxFrames: CMItemCount,
  processingFormat: UnsafePointer<AudioStreamBasicDescription>
) {
  let storage = MTAudioProcessingTapGetStorage(tap)
  let ctx = Unmanaged<DvaAudioTapContext>.fromOpaque(storage).takeUnretainedValue()
  let asbd = processingFormat.pointee
  ctx.sampleRate = asbd.mSampleRate > 0 ? asbd.mSampleRate : 48000.0
  ctx.isFloat32 = (asbd.mFormatFlags & kAudioFormatFlagIsFloat) != 0 && asbd.mBitsPerChannel == 32
  ctx.isInterleaved = (asbd.mFormatFlags & kAudioFormatFlagIsNonInterleaved) == 0
  ctx.channelCount = Int(max(1, asbd.mChannelsPerFrame))
  ctx.dsp.prepare(sampleRate: ctx.sampleRate)
}

private func dvaTapUnprepare(tap: MTAudioProcessingTap) {
  let storage = MTAudioProcessingTapGetStorage(tap)
  let ctx = Unmanaged<DvaAudioTapContext>.fromOpaque(storage).takeUnretainedValue()
  ctx.dsp.resetStates()
}

private func dvaTapProcess(
  tap: MTAudioProcessingTap,
  numberFrames: CMItemCount,
  flags: MTAudioProcessingTapFlags,
  bufferListInOut: UnsafeMutablePointer<AudioBufferList>,
  numberFramesOut: UnsafeMutablePointer<CMItemCount>,
  flagsOut: UnsafeMutablePointer<MTAudioProcessingTapFlags>
) {
  let status = MTAudioProcessingTapGetSourceAudio(
    tap,
    numberFrames,
    bufferListInOut,
    flagsOut,
    nil,
    numberFramesOut
  )
  guard status == noErr else { return }
  let frames = Int(numberFramesOut.pointee)
  guard frames > 0 else { return }

  let storage = MTAudioProcessingTapGetStorage(tap)
  let ctx = Unmanaged<DvaAudioTapContext>.fromOpaque(storage).takeUnretainedValue()
  guard ctx.isFloat32 else { return }

  let abl = UnsafeMutableAudioBufferListPointer(bufferListInOut)
  if !ctx.isInterleaved && abl.count >= 2,
     let ptrL = abl[0].mData?.assumingMemoryBound(to: Float.self),
     let ptrR = abl[1].mData?.assumingMemoryBound(to: Float.self) {
    ctx.dsp.processBuffers(left: ptrL, right: ptrR, frameCount: frames, interleavedStereo: false)
  } else if ctx.isInterleaved && abl.count >= 1 && ctx.channelCount >= 2,
            let ptr = abl[0].mData?.assumingMemoryBound(to: Float.self) {
    ctx.dsp.processBuffers(left: ptr, right: nil, frameCount: frames, interleavedStereo: true)
  } else if abl.count >= 1,
            let ptrMono = abl[0].mData?.assumingMemoryBound(to: Float.self) {
    ctx.dsp.processBuffers(left: ptrMono, right: nil, frameCount: frames, interleavedStereo: false)
  }
}

private func dvaCreateAudioMix(for audioTrack: AVAssetTrack, dsp: DvaAudioDspCore) -> AVMutableAudioMix? {
  let ctx = DvaAudioTapContext(dsp: dsp)
  let retainedPtr = Unmanaged.passRetained(ctx).toOpaque()
  var callbacks = MTAudioProcessingTapCallbacks(
    version: kMTAudioProcessingTapCallbacksVersion_0,
    clientInfo: retainedPtr,
    init: dvaTapInit,
    finalize: dvaTapFinalize,
    prepare: dvaTapPrepare,
    unprepare: dvaTapUnprepare,
    process: dvaTapProcess
  )
  var tapOut: MTAudioProcessingTap?
  let status = MTAudioProcessingTapCreate(
    kCFAllocatorDefault,
    &callbacks,
    kMTAudioProcessingTapCreationFlag_PostEffects,
    &tapOut
  )
  guard status == noErr, let tap = tapOut else {
    Unmanaged<DvaAudioTapContext>.fromOpaque(retainedPtr).release()
    return nil
  }
  let inputParams = AVMutableAudioMixInputParameters(track: audioTrack)
  inputParams.audioTapProcessor = tap
  let mix = AVMutableAudioMix()
  mix.inputParameters = [inputParams]
  return mix
}

// MARK: - HLS Real-Time Segment Audio Extractor + AVAudioEngine PLL Sync

private struct DvaHlsSegmentSpec: Sendable {
  let index: Int
  let url: URL
  let startSec: Double
  let durationSec: Double
  let mapUrl: URL?
  let keyUrl: URL?
  let keyIv: Data?
  let mediaSequence: Int
}

private final class DvaPcmRingBuffer: @unchecked Sendable {
  private let lock = NSLock()
  private var left: [Float]
  private var right: [Float]
  private let capacity: Int
  private var readIdx: Int = 0
  private var writeIdx: Int = 0
  private var count: Int = 0
  private var headTimeSec: Double = 0.0
  private var hasValidHead: Bool = false
  private var underrunAccum: Int = 0
  let sampleRate: Double = 48000.0

  init(seconds: Double = 16.0) {
    let cap = max(48000 * 4, Int(48000.0 * seconds))
    self.capacity = cap
    self.left = [Float](repeating: 0, count: cap)
    self.right = [Float](repeating: 0, count: cap)
  }

  func reset(startTimeSec: Double) {
    lock.lock()
    readIdx = 0
    writeIdx = 0
    count = 0
    headTimeSec = startTimeSec
    hasValidHead = false
    underrunAccum = 0
    lock.unlock()
  }

  func availableFrames() -> Int {
    lock.lock()
    let c = count
    lock.unlock()
    return c
  }

  func underrunFramesCount() -> Int {
    lock.lock()
    let u = underrunAccum
    lock.unlock()
    return u
  }

  func freeFrames() -> Int {
    lock.lock()
    let f = capacity - count
    lock.unlock()
    return f
  }

  func currentTimeSec() -> (time: Double, valid: Bool, bufferedSec: Double) {
    lock.lock()
    let t = headTimeSec
    let v = hasValidHead
    let b = Double(count) / sampleRate
    lock.unlock()
    return (t, v, b)
  }

  func append(leftSrc: UnsafePointer<Float>, rightSrc: UnsafePointer<Float>, frameCount: Int, startTimeIfEmpty: Double) -> Int {
    guard frameCount > 0 else { return 0 }
    lock.lock()
    if !hasValidHead && count == 0 {
      headTimeSec = startTimeIfEmpty
      hasValidHead = true
    }
    let toWrite = min(frameCount, capacity - count)
    if toWrite > 0 {
      let firstChunk = min(toWrite, capacity - writeIdx)
      left.withUnsafeMutableBufferPointer { dst in
        dst.baseAddress?.advanced(by: writeIdx).update(from: leftSrc, count: firstChunk)
      }
      right.withUnsafeMutableBufferPointer { dst in
        dst.baseAddress?.advanced(by: writeIdx).update(from: rightSrc, count: firstChunk)
      }
      let rem = toWrite - firstChunk
      if rem > 0 {
        left.withUnsafeMutableBufferPointer { dst in
          dst.baseAddress?.update(from: leftSrc.advanced(by: firstChunk), count: rem)
        }
        right.withUnsafeMutableBufferPointer { dst in
          dst.baseAddress?.update(from: rightSrc.advanced(by: firstChunk), count: rem)
        }
      }
      writeIdx = (writeIdx + toWrite) % capacity
      count += toWrite
    }
    lock.unlock()
    return toWrite
  }

  func pop(dstL: UnsafeMutablePointer<Float>, dstR: UnsafeMutablePointer<Float>, frameCount: Int) -> Int {
    guard frameCount > 0 else { return 0 }
    if !lock.try() { return 0 }
    let toRead = min(frameCount, count)
    if toRead > 0 {
      let firstChunk = min(toRead, capacity - readIdx)
      left.withUnsafeBufferPointer { src in
        if let base = src.baseAddress {
          dstL.update(from: base.advanced(by: readIdx), count: firstChunk)
        }
      }
      right.withUnsafeBufferPointer { src in
        if let base = src.baseAddress {
          dstR.update(from: base.advanced(by: readIdx), count: firstChunk)
        }
      }
      let rem = toRead - firstChunk
      if rem > 0 {
        left.withUnsafeBufferPointer { src in
          if let base = src.baseAddress {
            dstL.advanced(by: firstChunk).update(from: base, count: rem)
          }
        }
        right.withUnsafeBufferPointer { src in
          if let base = src.baseAddress {
            dstR.advanced(by: firstChunk).update(from: base, count: rem)
          }
        }
      }
      readIdx = (readIdx + toRead) % capacity
      count -= toRead
      headTimeSec += Double(toRead) / sampleRate
    }
    if toRead < frameCount {
      underrunAccum += (frameCount - toRead)
    } else {
      underrunAccum = 0
    }
    lock.unlock()
    return toRead
  }
}

private func dvaExtractAudioFromMpegTs(_ data: Data) -> (bytes: Data, fileExt: String)? {
  let count = data.count
  guard count >= 188 else { return nil }
  return data.withUnsafeBytes { rawBuf -> (Data, String)? in
    guard let p = rawBuf.bindMemory(to: UInt8.self).baseAddress else { return nil }
    var startOff = 0
    while startOff <= min(count - 188, 1880) {
      if p[startOff] == 0x47 && (startOff + 188 >= count || p[startOff + 188] == 0x47) {
        break
      }
      startOff += 1
    }
    guard startOff <= count - 188, p[startOff] == 0x47 else { return nil }

    // Pass 1: discover PMT PID and Audio PID from PAT/PMT
    var pmtPid: UInt16 = 0
    var audioPid: UInt16 = 0
    var audioExt = "aac"

    var off = startOff
    var scannedPackets = 0
    while off + 188 <= count && scannedPackets < 400 {
      if p[off] != 0x47 {
        off += 1
        continue
      }
      scannedPackets += 1
      let pid = (UInt16(p[off + 1] & 0x1F) << 8) | UInt16(p[off + 2])
      let pusi = (p[off + 1] & 0x40) != 0
      let afc = (p[off + 3] >> 4) & 0x03
      var pos = off + 4
      if afc == 2 || afc == 3 {
        if pos < off + 188 { pos += 1 + Int(p[pos]) }
      }
      if (afc == 1 || afc == 3), pusi, pos < off + 188 {
        if pid == 0 && pmtPid == 0 {
          let ptrField = Int(p[pos])
          let sec = pos + 1 + ptrField
          if sec + 12 <= off + 188 && p[sec] == 0x00 {
            let secLen = Int(((UInt16(p[sec + 1] & 0x0F) << 8) | UInt16(p[sec + 2])))
            var cur = sec + 8
            let end = min(off + 188, sec + 3 + secLen - 4)
            while cur + 4 <= end {
              let progNum = (UInt16(p[cur]) << 8) | UInt16(p[cur + 1])
              let candidate = (UInt16(p[cur + 2] & 0x1F) << 8) | UInt16(p[cur + 3])
              if progNum != 0 {
                pmtPid = candidate
                break
              }
              cur += 4
            }
          }
        } else if pmtPid != 0 && pid == pmtPid && audioPid == 0 {
          let ptrField = Int(p[pos])
          let sec = pos + 1 + ptrField
          if sec + 16 <= off + 188 && p[sec] == 0x02 {
            let secLen = Int(((UInt16(p[sec + 1] & 0x0F) << 8) | UInt16(p[sec + 2])))
            let progInfoLen = Int(((UInt16(p[sec + 10] & 0x0F) << 8) | UInt16(p[sec + 11])))
            var cur = sec + 12 + progInfoLen
            let end = min(off + 188, sec + 3 + secLen - 4)
            while cur + 5 <= end {
              let sType = p[cur]
              let elemPid = (UInt16(p[cur + 1] & 0x1F) << 8) | UInt16(p[cur + 2])
              let esInfoLen = Int(((UInt16(p[cur + 3] & 0x0F) << 8) | UInt16(p[cur + 4])))
              if sType == 0x0F || sType == 0x11 {
                audioPid = elemPid
                audioExt = "aac"
                break
              } else if sType == 0x03 || sType == 0x04 {
                audioPid = elemPid
                audioExt = "mp3"
                break
              } else if sType == 0x81 || sType == 0x87 {
                audioPid = elemPid
                audioExt = "ac3"
                break
              }
              cur += 5 + esInfoLen
            }
          }
        }
      }
      if audioPid != 0 { break }
      off += 188
    }

    // Fallback: locate audio PID by PES stream_id 0xC0..0xDF
    if audioPid == 0 {
      off = startOff
      scannedPackets = 0
      while off + 188 <= count && scannedPackets < 600 {
        if p[off] != 0x47 { off += 1; continue }
        scannedPackets += 1
        let pusi = (p[off + 1] & 0x40) != 0
        if pusi {
          let pid = (UInt16(p[off + 1] & 0x1F) << 8) | UInt16(p[off + 2])
          let afc = (p[off + 3] >> 4) & 0x03
          var pos = off + 4
          if afc == 2 || afc == 3, pos < off + 188 { pos += 1 + Int(p[pos]) }
          if (afc == 1 || afc == 3), pos + 9 <= off + 188 {
            if p[pos] == 0x00 && p[pos + 1] == 0x00 && p[pos + 2] == 0x01 {
              let sid = p[pos + 3]
              if sid >= 0xC0 && sid <= 0xDF {
                audioPid = pid
                audioExt = "aac"
                break
              }
            }
          }
        }
        off += 188
      }
    }

    guard audioPid != 0 else { return nil }

    // Pass 2: collect elementary stream payload from audioPid
    var out = Data()
    out.reserveCapacity(min(count / 4, 262144))
    off = startOff
    var seenFirstPes = false
    while off + 188 <= count {
      if p[off] != 0x47 {
        off += 1
        continue
      }
      let pid = (UInt16(p[off + 1] & 0x1F) << 8) | UInt16(p[off + 2])
      if pid == audioPid {
        let pusi = (p[off + 1] & 0x40) != 0
        let afc = (p[off + 3] >> 4) & 0x03
        var pos = off + 4
        if afc == 2 || afc == 3, pos < off + 188 {
          pos += 1 + Int(p[pos])
        }
        if (afc == 1 || afc == 3), pos < off + 188 {
          if pusi && pos + 9 <= off + 188 && p[pos] == 0x00 && p[pos + 1] == 0x00 && p[pos + 2] == 0x01 {
            let pesHdrLen = Int(p[pos + 8])
            let payloadStart = pos + 9 + pesHdrLen
            if payloadStart < off + 188 {
              seenFirstPes = true
              out.append(p.advanced(by: payloadStart), count: (off + 188) - payloadStart)
            }
          } else if seenFirstPes {
            out.append(p.advanced(by: pos), count: (off + 188) - pos)
          }
        }
      }
      off += 188
    }

    guard out.count >= 64 else { return nil }
    // Align to ADTS syncword 0xFFFx for .aac if leading junk bytes exist
    if audioExt == "aac" {
      let bytes = [UInt8](out.prefix(min(out.count, 512)))
      var syncIdx: Int? = nil
      if bytes.count >= 2 {
        for i in 0..<(bytes.count - 1) {
          if bytes[i] == 0xFF && (bytes[i + 1] & 0xF0) == 0xF0 {
            syncIdx = i
            break
          }
        }
      }
      if let s = syncIdx, s > 0 {
        out = out.subdata(in: s..<out.count)
      }
    }
    return (out, audioExt)
  }
}

private func dvaAes128DecryptCbc(_ data: Data, key: Data, iv: Data) -> Data? {
  #if canImport(CommonCrypto)
  guard key.count == 16, iv.count == 16, !data.isEmpty else { return nil }
  var outData = Data(count: data.count + kCCBlockSizeAES128)
  var outLen: Int = 0
  let outCap = outData.count
  let status = outData.withUnsafeMutableBytes { outPtr in
    data.withUnsafeBytes { inPtr in
      key.withUnsafeBytes { keyPtr in
        iv.withUnsafeBytes { ivPtr in
          CCCrypt(
            CCOperation(kCCDecrypt),
            CCAlgorithm(kCCAlgorithmAES),
            CCOptions(kCCOptionPKCS7Padding),
            keyPtr.baseAddress, key.count,
            ivPtr.baseAddress,
            inPtr.baseAddress, data.count,
            outPtr.baseAddress, outCap,
            &outLen
          )
        }
      }
    }
  }
  guard status == kCCSuccess, outLen > 0 else { return nil }
  outData.count = outLen
  return outData
  #else
  return nil
  #endif
}

private func dvaDecodeAudioFileToStereo48k(_ fileUrl: URL) -> (left: [Float], right: [Float])? {
  guard let targetFormat = AVAudioFormat(
    commonFormat: .pcmFormatFloat32,
    sampleRate: 48000.0,
    channels: 2,
    interleaved: false
  ) else {
    return nil
  }

  // Try AVAudioFile first (handles ADTS .aac, .mp3, .ac3, .m4a cleanly)
  if let audioFile = try? AVAudioFile(forReading: fileUrl) {
    let srcFormat = audioFile.processingFormat
    let totalFrames = AVAudioFrameCount(max(0, audioFile.length))
    if totalFrames > 0 {
      if abs(srcFormat.sampleRate - 48000.0) < 1.0 && srcFormat.channelCount == 2 && srcFormat.commonFormat == .pcmFormatFloat32 && !srcFormat.isInterleaved {
        guard let buf = AVAudioPCMBuffer(pcmFormat: srcFormat, frameCapacity: totalFrames) else { return nil }
        do {
          try audioFile.read(into: buf)
          let n = Int(buf.frameLength)
          if n > 0, let ch = buf.floatChannelData {
            return (Array(UnsafeBufferPointer(start: ch[0], count: n)), Array(UnsafeBufferPointer(start: ch[1], count: n)))
          }
        } catch {}
      } else if let converter = AVAudioConverter(from: srcFormat, to: targetFormat) {
        let ratio = 48000.0 / max(8000.0, srcFormat.sampleRate)
        let estOut = Int(ceil(Double(totalFrames) * ratio)) + 2048
        var outL = [Float](); outL.reserveCapacity(estOut)
        var outR = [Float](); outR.reserveCapacity(estOut)
        let inChunk: AVAudioFrameCount = 8192
        let outCap = AVAudioFrameCount(Double(inChunk) * ratio + 1024)
        guard let inBuf = AVAudioPCMBuffer(pcmFormat: srcFormat, frameCapacity: inChunk),
              let outBuf = AVAudioPCMBuffer(pcmFormat: targetFormat, frameCapacity: outCap) else {
          return nil
        }
        var eof = false
        while !eof {
          outBuf.frameLength = outCap
          var err: NSError? = nil
          let status = converter.convert(to: outBuf, error: &err) { _, outStatus in
            do {
              inBuf.frameLength = 0
              try audioFile.read(into: inBuf)
              if inBuf.frameLength == 0 {
                eof = true
                outStatus.pointee = .endOfStream
                return nil
              }
              outStatus.pointee = .haveData
              return inBuf
            } catch {
              eof = true
              outStatus.pointee = .endOfStream
              return nil
            }
          }
          if status == .error || err != nil { break }
          let n = Int(outBuf.frameLength)
          if n > 0, let ch = outBuf.floatChannelData {
            outL.append(contentsOf: UnsafeBufferPointer(start: ch[0], count: n))
            outR.append(contentsOf: UnsafeBufferPointer(start: ch[1], count: n))
          }
          if status == .endOfStream { break }
        }
        if !outL.isEmpty {
          return (outL, outR)
        }
      }
    }
  }

  // Fallback: AVAssetReader (handles fMP4 .mp4/.m4s segments natively)
  let asset = AVURLAsset(url: fileUrl)
  guard let reader = try? AVAssetReader(asset: asset),
        let track = asset.tracks(withMediaType: .audio).first else {
    return nil
  }
  let outputSettings: [String: Any] = [
    AVFormatIDKey: kAudioFormatLinearPCM,
    AVSampleRateKey: 48000.0,
    AVNumberOfChannelsKey: 2,
    AVLinearPCMBitDepthKey: 32,
    AVLinearPCMIsFloatKey: true,
    AVLinearPCMIsBigEndianKey: false,
    AVLinearPCMIsNonInterleaved: true
  ]
  let output = AVAssetReaderTrackOutput(track: track, outputSettings: outputSettings)
  output.alwaysCopiesSampleData = false
  guard reader.canAdd(output) else { return nil }
  reader.add(output)
  guard reader.startReading() else { return nil }

  var outL = [Float]()
  var outR = [Float]()
  while reader.status == .reading, let sbuf = output.copyNextSampleBuffer() {
    let n = CMSampleBufferGetNumSamples(sbuf)
    if n <= 0 { continue }
    var blockBuf: CMBlockBuffer?
    let ablSize = MemoryLayout<AudioBufferList>.size + MemoryLayout<AudioBuffer>.size
    let rawAbl = UnsafeMutableRawPointer.allocate(byteCount: ablSize, alignment: MemoryLayout<AudioBufferList>.alignment)
    defer { rawAbl.deallocate() }
    let ablPtr = rawAbl.assumingMemoryBound(to: AudioBufferList.self)
    let st = CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer(
      sbuf,
      bufferListSizeNeededOut: nil,
      bufferListOut: ablPtr,
      bufferListSize: ablSize,
      blockBufferAllocator: nil,
      blockBufferMemoryAllocator: nil,
      flags: UInt32(kCMSampleBufferFlag_AudioBufferList_Assure16ByteAlignment),
      blockBufferOut: &blockBuf
    )
    if st == noErr {
      let abl = UnsafeMutableAudioBufferListPointer(ablPtr)
      if abl.count >= 2,
         let pL = abl[0].mData?.assumingMemoryBound(to: Float.self),
         let pR = abl[1].mData?.assumingMemoryBound(to: Float.self) {
        let frames = min(n, Int(abl[0].mDataByteSize) / 4)
        if frames > 0 {
          outL.append(contentsOf: UnsafeBufferPointer(start: pL, count: frames))
          outR.append(contentsOf: UnsafeBufferPointer(start: pR, count: frames))
        }
      }
    }
  }
  return outL.isEmpty ? nil : (outL, outR)
}

private final class DvaHlsAudioEngine: @unchecked Sendable {
  private let dsp: DvaAudioDspCore
  private weak var ownerPlayer: VideoPlayer?
  private let workQueue = DispatchQueue(label: "com.dangvietanh.dvaplay.hlsaudio", qos: .userInitiated)
  private let stateLock = NSLock()

  private var audioEngine: AVAudioEngine?
  private var sourceNode: AVAudioSourceNode?
  private var timePitchNode: AVAudioUnitTimePitch?
  private let ring = DvaPcmRingBuffer(seconds: 16.0)

  private var syncTimer: DispatchSourceTimer?
  private var isRunning = false
  private var isEngineAudible = false
  private var currentGeneration: UInt64 = 0
  private var currentUrlStr: String = ""
  private var segments: [DvaHlsSegmentSpec] = []
  private var nextFetchSegIdx: Int = 0
  private var isFetchingSeg: Bool = false
  private var initMapCache: [String: Data] = [:]
  private var aesKeyCache: [String: Data] = [:]
  private var engineVolume: Float = 1.0
  private var engineFadeScale: Float = 0.0
  private var fadeGen: UInt64 = 0
  private var fadeTimer: DispatchSourceTimer?
  private var isPausedForRateZero: Bool = false
  private var fetchTask: URLSessionDataTask?
  private var configChangeObserver: NSObjectProtocol?
  private let session: URLSession

  init(dsp: DvaAudioDspCore, ownerPlayer: VideoPlayer) {
    self.dsp = dsp
    self.ownerPlayer = ownerPlayer
    let cfg = URLSessionConfiguration.ephemeral
    cfg.timeoutIntervalForRequest = 10
    cfg.timeoutIntervalForResource = 15
    cfg.requestCachePolicy = .reloadIgnoringLocalAndRemoteCacheData
    self.session = URLSession(configuration: cfg)
    self.configChangeObserver = NotificationCenter.default.addObserver(
      forName: .AVAudioEngineConfigurationChange,
      object: nil,
      queue: .main
    ) { [weak self] notif in
      guard let self else { return }
      self.stateLock.lock()
      let curEng = self.audioEngine
      self.stateLock.unlock()
      if let curEng, (notif.object as? AVAudioEngine) === curEng {
        self.invalidateAudioEngine()
      }
    }
  }

  deinit {
    if let obs = configChangeObserver {
      NotificationCenter.default.removeObserver(obs)
      configChangeObserver = nil
    }
    stop()
    session.invalidateAndCancel()
  }

  func setVolume(_ vol: Float) {
    let clamped = max(0.0, min(1.0, vol))
    stateLock.lock()
    engineVolume = clamped
    let scale = engineFadeScale
    let eng = audioEngine
    stateLock.unlock()
    eng?.mainMixerNode.outputVolume = clamped * scale
  }

  private func cancelFadeTimerLocked() {
    fadeGen &+= 1
    fadeTimer?.cancel()
    fadeTimer = nil
  }

  private func runFade(toEngineActive: Bool, onComplete: (@Sendable () -> Void)? = nil) {
    stateLock.lock()
    fadeGen &+= 1
    let myFadeGen = fadeGen
    fadeTimer?.cancel()
    let t = DispatchSource.makeTimerSource(queue: .main)
    fadeTimer = t
    if toEngineActive {
      engineFadeScale = 0.0
    }
    stateLock.unlock()

    let totalSteps = 8
    var step = 0
    t.schedule(deadline: .now(), repeating: .milliseconds(15))
    t.setEventHandler { [weak self] in
      guard let self else {
        t.cancel()
        return
      }
      self.stateLock.lock()
      let valid = (self.fadeGen == myFadeGen)
      let vol = self.engineVolume
      let eng = self.audioEngine
      if !valid {
        self.stateLock.unlock()
        t.cancel()
        return
      }
      step += 1
      let frac = min(1.0, Float(step) / Float(totalSteps))
      let mix: Float = toEngineActive ? frac : (1.0 - frac)
      self.engineFadeScale = mix
      self.stateLock.unlock()

      eng?.mainMixerNode.outputVolume = vol * mix
      self.ownerPlayer?.dvaSetHlsAudioOverrideMix(mix)

      if step >= totalSteps {
        self.stateLock.lock()
        if self.fadeGen == myFadeGen {
          self.fadeTimer?.cancel()
          self.fadeTimer = nil
        }
        self.stateLock.unlock()
        t.cancel()
        onComplete?()
      }
    }
    t.resume()
  }

  func fadeOutAndStop() {
    stateLock.lock()
    let audible = isEngineAudible
    let running = isRunning
    if !running {
      stateLock.unlock()
      return
    }
    isEngineAudible = false
    stateLock.unlock()

    if !audible {
      stop()
      return
    }
    runFade(toEngineActive: false) { [weak self] in
      self?.stop()
    }
  }

  func pauseForInterruption() {
    stateLock.lock()
    cancelFadeTimerLocked()
    isEngineAudible = false
    engineFadeScale = 0.0
    let eng = audioEngine
    stateLock.unlock()
    eng?.pause()
    releaseAvPlayerAudioOverride()
  }

  private func invalidateAudioEngine() {
    stateLock.lock()
    cancelFadeTimerLocked()
    isEngineAudible = false
    engineFadeScale = 0.0
    let eng = audioEngine
    let src = sourceNode
    let pitch = timePitchNode
    audioEngine = nil
    sourceNode = nil
    timePitchNode = nil
    stateLock.unlock()

    eng?.pause()
    eng?.stop()
    if let eng {
      if let src { eng.detach(src) }
      if let pitch { eng.detach(pitch) }
    }
    releaseAvPlayerAudioOverride()
  }

  func start(hlsUrl: URL, forceRestart: Bool = false) {
    let urlStr = hlsUrl.absoluteString
    stateLock.lock()
    if !forceRestart && isRunning && currentUrlStr == urlStr {
      stateLock.unlock()
      return
    }
    cancelFadeTimerLocked()
    currentGeneration &+= 1
    let gen = currentGeneration
    currentUrlStr = urlStr
    isRunning = true
    isEngineAudible = false
    engineFadeScale = 0.0
    segments = []
    nextFetchSegIdx = 0
    isFetchingSeg = false
    fetchTask?.cancel()
    fetchTask = nil
    stateLock.unlock()

    if forceRestart {
      invalidateAudioEngine()
    }
    dsp.setTelemetryMode("hls_preparing", active: false)
    releaseAvPlayerAudioOverride()
    setupAudioEngineIfNeeded()
    startSyncTimer(generation: gen)

    workQueue.async { [weak self] in
      self?.loadPlaylistAndPrime(hlsUrl: hlsUrl, generation: gen)
    }
  }

  func stop() {
    stateLock.lock()
    cancelFadeTimerLocked()
    currentGeneration &+= 1
    isRunning = false
    isEngineAudible = false
    engineFadeScale = 0.0
    currentUrlStr = ""
    segments = []
    isFetchingSeg = false
    fetchTask?.cancel()
    fetchTask = nil
    let timer = syncTimer
    syncTimer = nil
    let eng = audioEngine
    stateLock.unlock()

    timer?.cancel()
    eng?.pause()
    eng?.stop()
    ring.reset(startTimeSec: 0)
    releaseAvPlayerAudioOverride()
    cleanupTempDir()
  }

  private func isValidGen(_ gen: UInt64) -> Bool {
    stateLock.lock()
    let ok = isRunning && currentGeneration == gen
    stateLock.unlock()
    return ok
  }

  private func setupAudioEngineIfNeeded() {
    stateLock.lock()
    if audioEngine != nil {
      stateLock.unlock()
      return
    }
    let eng = AVAudioEngine()
    guard let format = AVAudioFormat(
      commonFormat: .pcmFormatFloat32,
      sampleRate: 48000.0,
      channels: 2,
      interleaved: false
    ) else {
      stateLock.unlock()
      return
    }
    let pitch = AVAudioUnitTimePitch()
    pitch.rate = 1.0
    pitch.pitch = 0.0
    let dspRef = self.dsp
    let ringRef = self.ring

    let src = AVAudioSourceNode(format: format) { _, _, frameCount, audioBufferList -> OSStatus in
      let frames = Int(frameCount)
      let abl = UnsafeMutableAudioBufferListPointer(audioBufferList)
      guard abl.count >= 2,
            let ptrL = abl[0].mData?.assumingMemoryBound(to: Float.self),
            let ptrR = abl[1].mData?.assumingMemoryBound(to: Float.self) else {
        return noErr
      }
      let popped = ringRef.pop(dstL: ptrL, dstR: ptrR, frameCount: frames)
      if popped < frames {
        let rem = frames - popped
        ptrL.advanced(by: popped).update(repeating: 0, count: rem)
        ptrR.advanced(by: popped).update(repeating: 0, count: rem)
      }
      if popped > 0 {
        dspRef.processBuffers(left: ptrL, right: ptrR, frameCount: popped, interleavedStereo: false)
      }
      return noErr
    }

    eng.attach(src)
    eng.attach(pitch)
    eng.connect(src, to: pitch, format: format)
    eng.connect(pitch, to: eng.mainMixerNode, format: format)
    eng.mainMixerNode.outputVolume = engineVolume
    eng.prepare()

    audioEngine = eng
    sourceNode = src
    timePitchNode = pitch
    stateLock.unlock()
    dsp.prepare(sampleRate: 48000.0)
  }

  private func engageAvPlayerAudioOverride() {
    DispatchQueue.main.async { [weak self] in
      guard let self, let owner = self.ownerPlayer else { return }
      owner.dvaSetHlsAudioOverride(true)
    }
  }

  private func releaseAvPlayerAudioOverride() {
    DispatchQueue.main.async { [weak self] in
      guard let self, let owner = self.ownerPlayer else { return }
      owner.dvaSetHlsAudioOverride(false)
    }
  }

  private func fetchDataSync(_ url: URL, generation: UInt64) -> (data: Data?, finalUrl: URL?) {
    guard isValidGen(generation) else { return (nil, nil) }
    var req = URLRequest(url: url)
    req.timeoutInterval = 8.0
    if url.host != "127.0.0.1" && url.host != "localhost" {
      req.setValue("https://dangvietanh.com/", forHTTPHeaderField: "Referer")
      req.setValue("https://dangvietanh.com", forHTTPHeaderField: "Origin")
      req.setValue("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1", forHTTPHeaderField: "User-Agent")
    }
    let sem = DispatchSemaphore(value: 0)
    var outData: Data? = nil
    var outUrl: URL? = url
    let task = session.dataTask(with: req) { data, resp, _ in
      if let http = resp as? HTTPURLResponse, http.statusCode >= 200 && http.statusCode < 400 {
        outData = data
        outUrl = http.url ?? url
      }
      sem.signal()
    }
    stateLock.lock()
    fetchTask = task
    stateLock.unlock()
    task.resume()
    _ = sem.wait(timeout: .now() + 9.0)
    return (outData, outUrl)
  }

  private func parseAttributeUri(from line: String, base: URL) -> URL? {
    guard let r = line.range(of: "URI=\\"") else { return nil }
    let tail = line[r.upperBound...]
    guard let end = tail.firstIndex(of: "\\"") else { return nil }
    let raw = String(line[r.upperBound..<end])
    return URL(string: raw, relativeTo: base)?.absoluteURL
  }

  private func parseHexIv(_ hex: String) -> Data? {
    var clean = hex.trimmingCharacters(in: .whitespacesAndNewlines)
    if clean.lowercased().hasPrefix("0x") { clean = String(clean.dropFirst(2)) }
    guard clean.count == 32 else { return nil }
    var out = Data(capacity: 16)
    var idx = clean.startIndex
    for _ in 0..<16 {
      let nxt = clean.index(idx, offsetBy: 2)
      guard let b = UInt8(clean[idx..<nxt], radix: 16) else { return nil }
      out.append(b)
      idx = nxt
    }
    return out
  }

  private func loadPlaylistAndPrime(hlsUrl: URL, generation: UInt64) {
    let first = fetchDataSync(hlsUrl, generation: generation)
    guard isValidGen(generation),
          let rawData = first.data,
          var text = String(data: rawData, encoding: .utf8),
          text.contains("#EXTM3U") else {
      dsp.setTelemetryMode("fallback", active: false)
      return
    }
    var baseUrl = first.finalUrl ?? hlsUrl

    // If Master Playlist: prefer TYPE=AUDIO rendition (tiny!), else first video variant
    if text.contains("#EXT-X-STREAM-INF") {
      let norm = text.replacingOccurrences(of: "\\r\\n", with: "\\n").replacingOccurrences(of: "\\r", with: "\\n")
      let lines = norm.components(separatedBy: "\\n")
      var targetVariant: URL? = nil
      for line in lines {
        let t = line.trimmingCharacters(in: .whitespaces)
        if t.hasPrefix("#EXT-X-MEDIA") && t.contains("TYPE=AUDIO") {
          if let u = parseAttributeUri(from: t, base: baseUrl) {
            targetVariant = u
            if t.contains("DEFAULT=YES") { break }
          }
        }
      }
      if targetVariant == nil {
        var expectUri = false
        for line in lines {
          let t = line.trimmingCharacters(in: .whitespaces)
          if t.hasPrefix("#EXT-X-STREAM-INF") {
            expectUri = true
          } else if expectUri && !t.isEmpty && !t.hasPrefix("#") {
            targetVariant = URL(string: t, relativeTo: baseUrl)?.absoluteURL
            break
          }
        }
      }
      guard let variantUrl = targetVariant else {
        dsp.setTelemetryMode("fallback", active: false)
        return
      }
      let second = fetchDataSync(variantUrl, generation: generation)
      guard isValidGen(generation),
            let vData = second.data,
            let vText = String(data: vData, encoding: .utf8),
            vText.contains("#EXTM3U") else {
        dsp.setTelemetryMode("fallback", active: false)
        return
      }
      text = vText
      baseUrl = second.finalUrl ?? variantUrl
    }

    // Parse Media Playlist segments
    let norm = text.replacingOccurrences(of: "\\r\\n", with: "\\n").replacingOccurrences(of: "\\r", with: "\\n")
    let lines = norm.components(separatedBy: "\\n")
    var parsed: [DvaHlsSegmentSpec] = []
    var curDur: Double = 0
    var accTime: Double = 0
    var curMapUrl: URL? = nil
    var curKeyUrl: URL? = nil
    var curKeyIv: Data? = nil
    var mediaSeq = 0

    for line in lines {
      let t = line.trimmingCharacters(in: .whitespaces)
      if t.isEmpty { continue }
      if t.hasPrefix("#EXT-X-MEDIA-SEQUENCE:") {
        let val = t.dropFirst("#EXT-X-MEDIA-SEQUENCE:".count).trimmingCharacters(in: .whitespaces)
        mediaSeq = Int(val) ?? 0
      } else if t.hasPrefix("#EXT-X-MAP:") {
        curMapUrl = parseAttributeUri(from: t, base: baseUrl)
      } else if t.hasPrefix("#EXT-X-KEY:") {
        if t.contains("METHOD=NONE") {
          curKeyUrl = nil
          curKeyIv = nil
        } else if t.contains("METHOD=AES-128") {
          curKeyUrl = parseAttributeUri(from: t, base: baseUrl)
          if let ivRange = t.range(of: "IV=") {
            let after = String(t[ivRange.upperBound...]).split(separator: ",").first.map(String.init) ?? ""
            curKeyIv = parseHexIv(after)
          } else {
            curKeyIv = nil
          }
        }
      } else if t.hasPrefix("#EXTINF:") {
        let after = t.dropFirst("#EXTINF:".count)
        let numStr = after.split(separator: ",").first.map(String.init) ?? ""
        curDur = max(0.2, Double(numStr.trimmingCharacters(in: .whitespaces)) ?? 4.0)
      } else if !t.hasPrefix("#") {
        if let segUrl = URL(string: t, relativeTo: baseUrl)?.absoluteURL {
          let dur = curDur > 0 ? curDur : 4.0
          let seq = mediaSeq + parsed.count
          parsed.append(DvaHlsSegmentSpec(
            index: parsed.count,
            url: segUrl,
            startSec: accTime,
            durationSec: dur,
            mapUrl: curMapUrl,
            keyUrl: curKeyUrl,
            keyIv: curKeyIv,
            mediaSequence: seq
          ))
          accTime += dur
          curDur = 0
        }
      }
    }

    guard !parsed.isEmpty, isValidGen(generation) else {
      dsp.setTelemetryMode("fallback", active: false)
      return
    }

    let nowPos = readPlayerTimeOnMain()
    let startIdx = findSegmentIndex(in: parsed, at: nowPos)

    stateLock.lock()
    segments = parsed
    nextFetchSegIdx = startIdx
    stateLock.unlock()

    ring.reset(startTimeSec: nowPos)
    fetchNextSegmentIfNeeded(generation: generation, skipToTime: nowPos)
  }

  private func readPlayerTimeOnMain() -> Double {
    let s = ownerPlayer?.ref.currentTime().seconds ?? 0
    return (s.isFinite && s >= 0) ? s : 0
  }

  private func findSegmentIndex(in segs: [DvaHlsSegmentSpec], at timeSec: Double) -> Int {
    guard !segs.isEmpty else { return 0 }
    var lo = 0
    var hi = segs.count - 1
    while lo <= hi {
      let mid = (lo + hi) / 2
      let s = segs[mid]
      if timeSec < s.startSec {
        hi = mid - 1
      } else if timeSec >= s.startSec + s.durationSec {
        lo = mid + 1
      } else {
        return mid
      }
    }
    return max(0, min(segs.count - 1, lo))
  }

  private func fetchNextSegmentIfNeeded(generation: UInt64, skipToTime: Double? = nil) {
    stateLock.lock()
    guard isRunning && currentGeneration == generation && !isFetchingSeg else {
      stateLock.unlock()
      return
    }
    guard nextFetchSegIdx >= 0 && nextFetchSegIdx < segments.count else {
      stateLock.unlock()
      return
    }
    // Keep max ~10s buffered ahead so we don't waste bandwidth
    if skipToTime == nil && Double(ring.availableFrames()) / ring.sampleRate > 9.5 {
      stateLock.unlock()
      return
    }
    let spec = segments[nextFetchSegIdx]
    isFetchingSeg = true
    stateLock.unlock()

    workQueue.async { [weak self] in
      guard let self else { return }
      defer {
        self.stateLock.lock()
        if self.currentGeneration == generation {
          self.isFetchingSeg = false
        }
        self.stateLock.unlock()
      }
      guard self.isValidGen(generation) else { return }

      let segFetch = self.fetchDataSync(spec.url, generation: generation)
      guard self.isValidGen(generation), var segBytes = segFetch.data, !segBytes.isEmpty else {
        return
      }

      // Decrypt AES-128 if encrypted
      if let keyUrl = spec.keyUrl {
        let keyData: Data?
        if let cached = self.aesKeyCache[keyUrl.absoluteString] {
          keyData = cached
        } else {
          let kf = self.fetchDataSync(keyUrl, generation: generation)
          if let kd = kf.data, kd.count == 16 {
            self.aesKeyCache[keyUrl.absoluteString] = kd
            keyData = kd
          } else {
            keyData = nil
          }
        }
        if let kd = keyData {
          var iv = spec.keyIv ?? Data(count: 16)
          if spec.keyIv == nil {
            var seqBE = UInt64(spec.mediaSequence).bigEndian
            withUnsafeBytes(of: &seqBE) { raw in
              iv.replaceSubrange(8..<16, with: raw)
            }
          }
          if let dec = dvaAes128DecryptCbc(segBytes, key: kd, iv: iv) {
            segBytes = dec
          }
        }
      }

      let tempDir = FileManager.default.temporaryDirectory.appendingPathComponent("dva_hls_audio_dec", isDirectory: true)
      try? FileManager.default.createDirectory(at: tempDir, withIntermediateDirectories: true)

      var decoded: (left: [Float], right: [Float])? = nil

      if let mapUrl = spec.mapUrl {
        // fMP4 (.m4s) segment: concatenate init map + segment
        let mapData: Data?
        if let cached = self.initMapCache[mapUrl.absoluteString] {
          mapData = cached
        } else {
          let mf = self.fetchDataSync(mapUrl, generation: generation)
          if let md = mf.data, !md.isEmpty {
            self.initMapCache[mapUrl.absoluteString] = md
            mapData = md
          } else {
            mapData = nil
          }
        }
        if let md = mapData {
          var combined = Data(capacity: md.count + segBytes.count)
          combined.append(md)
          combined.append(segBytes)
          let tmpUrl = tempDir.appendingPathComponent("seg_\\(UUID().uuidString).mp4")
          if (try? combined.write(to: tmpUrl, options: .atomic)) != nil {
            decoded = dvaDecodeAudioFileToStereo48k(tmpUrl)
            try? FileManager.default.removeItem(at: tmpUrl)
          }
        }
      } else if let tsAudio = dvaExtractAudioFromMpegTs(segBytes) {
        let tmpUrl = tempDir.appendingPathComponent("seg_\\(UUID().uuidString).\\(tsAudio.fileExt)")
        if (try? tsAudio.bytes.write(to: tmpUrl, options: .atomic)) != nil {
          decoded = dvaDecodeAudioFileToStereo48k(tmpUrl)
          try? FileManager.default.removeItem(at: tmpUrl)
        }
      } else {
        // Audio-only AAC/MP3/M4A segment directly
        let ext = spec.url.pathExtension.isEmpty ? "aac" : spec.url.pathExtension.lowercased()
        let tmpUrl = tempDir.appendingPathComponent("seg_\\(UUID().uuidString).\\(ext)")
        if (try? segBytes.write(to: tmpUrl, options: .atomic)) != nil {
          decoded = dvaDecodeAudioFileToStereo48k(tmpUrl)
          try? FileManager.default.removeItem(at: tmpUrl)
        }
      }

      guard self.isValidGen(generation), let pcm = decoded, !pcm.left.isEmpty else {
        return
      }

      let totalFrames = min(pcm.left.count, pcm.right.count)
      var offsetFrames = 0
      var headStartSec = spec.startSec
      if let targetT = skipToTime {
        // Re-read latest player time after network fetch so initial lock lands dead-on
        let liveT = self.readPlayerTimeOnMain()
        let desired = (liveT >= spec.startSec && liveT < spec.startSec + spec.durationSec) ? liveT : targetT
        let deltaSec = max(0.0, desired - spec.startSec)
        offsetFrames = min(max(0, totalFrames - 1024), Int(deltaSec * self.ring.sampleRate))
        headStartSec = spec.startSec + Double(offsetFrames) / self.ring.sampleRate
      }

      let countToPush = totalFrames - offsetFrames
      if countToPush > 0 {
        pcm.left.withUnsafeBufferPointer { lBuf in
          pcm.right.withUnsafeBufferPointer { rBuf in
            guard let lPtr = lBuf.baseAddress, let rPtr = rBuf.baseAddress else { return }
            _ = self.ring.append(
              leftSrc: lPtr.advanced(by: offsetFrames),
              rightSrc: rPtr.advanced(by: offsetFrames),
              frameCount: countToPush,
              startTimeIfEmpty: headStartSec
            )
          }
        }
      }

      self.stateLock.lock()
      if self.currentGeneration == generation {
        self.nextFetchSegIdx = spec.index + 1
      }
      self.stateLock.unlock()
    }
  }

  private func startSyncTimer(generation: UInt64) {
    stateLock.lock()
    syncTimer?.cancel()
    let t = DispatchSource.makeTimerSource(queue: .main)
    t.schedule(deadline: .now() + .milliseconds(60), repeating: .milliseconds(60))
    t.setEventHandler { [weak self] in
      self?.onSyncTick(generation: generation)
    }
    syncTimer = t
    stateLock.unlock()
    t.resume()
  }

  private func onSyncTick(generation: UInt64) {
    guard isValidGen(generation), let owner = ownerPlayer else { return }
    let avPlayer = owner.ref

    // AirPlay / External Playback -> yield back cleanly to AVPlayer native audio
    if avPlayer.isExternalPlaybackActive {
      if isEngineAudible {
        isEngineAudible = false
        audioEngine?.pause()
        releaseAvPlayerAudioOverride()
        dsp.setTelemetryMode("fallback", active: false)
      }
      return
    }

    let rate = avPlayer.rate
    let isPlayingNow = rate > 0.01 && avPlayer.timeControlStatus == .playing
    let avTime = avPlayer.currentTime().seconds
    guard avTime.isFinite && avTime >= 0 else { return }

    if !isPlayingNow {
      if let eng = audioEngine, eng.isRunning {
        eng.pause()
        isPausedForRateZero = true
      }
      return
    }

    let ringInfo = ring.currentTimeSec()

    // Trigger next segment fetch whenever buffer < 8s
    if ringInfo.bufferedSec < 8.0 {
      fetchNextSegmentIfNeeded(generation: generation)
    }

    // If engine not yet audible, wait until >= 0.35s decoded PCM is ready
    if !isEngineAudible {
      if ringInfo.valid && ringInfo.bufferedSec >= 0.32 {
        let drift = avTime - ringInfo.time
        if abs(drift) > 0.55 {
          resyncToTime(avTime, generation: generation)
          return
        }
        if audioEngine == nil {
          setupAudioEngineIfNeeded()
        }
        guard let eng = audioEngine else { return }
        timePitchNode?.rate = max(0.5, min(2.0, rate))
        eng.mainMixerNode.outputVolume = 0.0
        if !eng.isRunning {
          do {
            try eng.start()
          } catch {
            invalidateAudioEngine()
            dsp.setTelemetryMode("fallback", active: false)
            return
          }
        }
        isEngineAudible = true
        isPausedForRateZero = false
        runFade(toEngineActive: true)
        dsp.setTelemetryMode("hls_engine", active: true)
      }
      return
    }

    // Engine is audible: ensure running after pause/interruption
    if audioEngine == nil {
      setupAudioEngineIfNeeded()
    }
    if let eng = audioEngine, !eng.isRunning {
      do {
        try eng.start()
        isPausedForRateZero = false
      } catch {
        invalidateAudioEngine()
        dsp.setTelemetryMode("fallback", active: false)
        return
      }
    }

    // Buffer underrun protection: yield cleanly back to AVPlayer while re-buffering
    if ring.underrunFramesCount() > 8600 {
      isEngineAudible = false
      audioEngine?.pause()
      releaseAvPlayerAudioOverride()
      dsp.setTelemetryMode("hls_preparing", active: false)
      resyncToTime(avTime, generation: generation)
      return
    }

    // PLL phase-lock drift correction against AVPlayer clock
    let drift = avTime - ringInfo.time
    if abs(drift) > 0.45 {
      // User scrubbed / skipped intro / jumped episode chapter
      isEngineAudible = false
      audioEngine?.pause()
      releaseAvPlayerAudioOverride()
      resyncToTime(avTime, generation: generation)
      return
    }

    let clampedRate = max(0.5, min(2.0, rate))
    if abs(drift) > 0.025 {
      // Subtle ±3.5% pitch-preserved speed nudge pulls audio smoothly back into 0ms lock
      let nudge = max(-0.035, min(0.035, Float(drift * 0.22)))
      timePitchNode?.rate = clampedRate * (1.0 + nudge)
    } else {
      timePitchNode?.rate = clampedRate
    }
  }

  private func resyncToTime(_ targetSec: Double, generation: UInt64) {
    stateLock.lock()
    guard isRunning && currentGeneration == generation, !segments.isEmpty else {
      stateLock.unlock()
      return
    }
    let idx = findSegmentIndex(in: segments, at: targetSec)
    nextFetchSegIdx = idx
    isFetchingSeg = false
    fetchTask?.cancel()
    fetchTask = nil
    stateLock.unlock()

    ring.reset(startTimeSec: targetSec)
    fetchNextSegmentIfNeeded(generation: generation, skipToTime: targetSec)
  }

  private func cleanupTempDir() {
    let tempDir = FileManager.default.temporaryDirectory.appendingPathComponent("dva_hls_audio_dec", isDirectory: true)
    try? FileManager.default.removeItem(at: tempDir)
  }
}

// MARK: - Per-Player Unified Audio Controller (MP4 Tap + HLS Engine + Route Observer)

internal final class DvaPlayerAudioController: @unchecked Sendable {
  private weak var ownerPlayer: VideoPlayer?
  private let dsp = DvaAudioDspCore()
  private var hlsEngine: DvaHlsAudioEngine?
  private var params = DvaAudioDspParams()
  private var shouldPreattachTap: Bool = false
  private var routeObserver: NSObjectProtocol?
  private var interruptionObserver: NSObjectProtocol?
  private var mediaResetObserver: NSObjectProtocol?
  private var bgObserver: NSObjectProtocol?
  private var fgObserver: NSObjectProtocol?
  private weak var attachedTapItem: AVPlayerItem?
  private var attachTask: Task<Void, Never>?

  init(owner: VideoPlayer) {
    self.ownerPlayer = owner
    let nc = NotificationCenter.default
    routeObserver = nc.addObserver(
      forName: AVAudioSession.routeChangeNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      self?.onRouteChanged()
    }
    interruptionObserver = nc.addObserver(
      forName: AVAudioSession.interruptionNotification,
      object: nil,
      queue: .main
    ) { [weak self] notif in
      guard let self else { return }
      let rawType = (notif.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt) ?? 0
      if rawType == AVAudioSession.InterruptionType.began.rawValue {
        self.hlsEngine?.pauseForInterruption()
      } else if rawType == AVAudioSession.InterruptionType.ended.rawValue {
        self.reapplyForCurrentItem(forceRebuild: true)
      }
    }
    mediaResetObserver = nc.addObserver(
      forName: AVAudioSession.mediaServicesWereResetNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      guard let self else { return }
      self.stopAllAudioHooks()
      self.hlsEngine = nil
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.30) { [weak self] in
        guard let self, self.params.enabled else { return }
        self.reapplyForCurrentItem(forceRebuild: true)
      }
    }
    #if os(iOS) && canImport(UIKit)
    bgObserver = nc.addObserver(
      forName: UIApplication.didEnterBackgroundNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      guard let self, let owner = self.ownerPlayer else { return }
      let playingInBg = owner.staysActiveInBackground && owner.ref.rate > 0.01
      if !playingInBg {
        self.stopAllAudioHooks()
        self.dsp.setTelemetryMode("bypass", active: false)
      }
    }
    fgObserver = nc.addObserver(
      forName: UIApplication.didBecomeActiveNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      guard let self else { return }
      self.dsp.updateRoute(DvaAudioOutputRoute.detectCurrent())
      guard self.params.enabled else { return }
      if let item = self.ownerPlayer?.ref.currentItem,
         !self.isItemHls(item).isHls,
         self.attachedTapItem === item,
         item.audioMix != nil {
        self.dsp.setTelemetryMode("mp4_tap", active: true)
        return
      }
      self.reapplyForCurrentItem(forceRebuild: true)
    }
    #endif
    dsp.updateRoute(DvaAudioOutputRoute.detectCurrent())
  }

  deinit {
    cleanup()
  }

  func updateConfigJson(_ json: String) {
    let next = DvaAudioDspParams.parse(json: json)
    let wasEnabled = params.enabled
    shouldPreattachTap = next.preattach || next.enabled
    params = next
    let route = DvaAudioOutputRoute.detectCurrent()
    dsp.updateConfig(next, route: route)

    if !next.enabled {
      if let hls = hlsEngine {
        hls.fadeOutAndStop()
      } else {
        ownerPlayer?.dvaSetHlsAudioOverride(false)
      }
      if shouldPreattachTap {
        // Keep MTAudioProcessingTap attached on MP4/Offline items (0ms toggle, 0% CPU passthrough)
        if attachedTapItem == nil, let cur = ownerPlayer?.ref.currentItem, !isItemHls(cur).isHls {
          ensureMp4TapAttachedIfNeeded()
        }
      } else {
        stopAllAudioHooks()
      }
      dsp.setTelemetryMode("bypass", active: false)
    } else if !wasEnabled || (attachedTapItem == nil && hlsEngine == nil) {
      reapplyForCurrentItem()
    } else if let cur = ownerPlayer?.ref.currentItem,
              !isItemHls(cur).isHls,
              attachedTapItem === cur,
              cur.audioMix != nil {
      dsp.setTelemetryMode("mp4_tap", active: true)
    }
  }

  func syncUserVolume(_ vol: Float) {
    hlsEngine?.setVolume(vol)
  }

  func onItemChanged(_ newItem: AVPlayerItem?) {
    attachTask?.cancel()
    attachTask = nil
    attachedTapItem = nil
    hlsEngine?.stop()
    if params.enabled, newItem != nil {
      reapplyForCurrentItem()
    } else if shouldPreattachTap, newItem != nil {
      ownerPlayer?.dvaSetHlsAudioOverride(false)
      dsp.setTelemetryMode("bypass", active: false)
      ensureMp4TapAttachedIfNeeded()
    } else {
      ownerPlayer?.dvaSetHlsAudioOverride(false)
      dsp.setTelemetryMode("bypass", active: false)
    }
  }

  private func ensureMp4TapAttachedIfNeeded() {
    guard shouldPreattachTap,
          let owner = ownerPlayer,
          let item = owner.ref.currentItem,
          !owner.ref.isExternalPlaybackActive else {
      return
    }
    let info = isItemHls(item)
    guard !info.isHls else { return }
    if attachedTapItem === item && item.audioMix != nil {
      return
    }
    attachTask?.cancel()
    let dspRef = self.dsp
    attachTask = Task { @MainActor [weak self] in
      guard let self,
            (self.params.enabled || self.shouldPreattachTap),
            let liveItem = self.ownerPlayer?.ref.currentItem,
            liveItem === item else {
        return
      }
      let tracks = (try? await liveItem.asset.loadTracks(withMediaType: .audio)) ?? []
      guard !Task.isCancelled,
            (self.params.enabled || self.shouldPreattachTap),
            self.ownerPlayer?.ref.currentItem === liveItem else {
        return
      }
      if liveItem.audioMix == nil, let audioTrack = tracks.first, let mix = dvaCreateAudioMix(for: audioTrack, dsp: dspRef) {
        liveItem.audioMix = mix
        self.attachedTapItem = liveItem
      } else if liveItem.audioMix != nil {
        self.attachedTapItem = liveItem
      }
      if self.params.enabled && self.attachedTapItem === liveItem {
        dspRef.setTelemetryMode("mp4_tap", active: true)
      }
    }
  }

  func onExternalPlaybackChanged(_ isExternal: Bool) {
    if isExternal {
      dsp.updateRoute(.airplay)
      hlsEngine?.stop()
      ownerPlayer?.dvaSetHlsAudioOverride(false)
      if params.enabled {
        dsp.setTelemetryMode("fallback", active: false)
      }
    } else {
      dsp.updateRoute(DvaAudioOutputRoute.detectCurrent())
      if params.enabled {
        reapplyForCurrentItem(forceRebuild: true)
      }
    }
  }

  func snapshotState() -> [String: Any] {
    let t = dsp.snapshotTelemetry()
    return [
      "active": t.active,
      "engineMode": t.engineMode,
      "route": t.route,
      "aiScene": t.aiScene,
      "aiActiveModes": t.aiActiveModes,
      "gainBoostDb": t.gainBoostDb
    ]
  }

  func stopAllAudioHooks() {
    attachTask?.cancel()
    attachTask = nil
    hlsEngine?.stop()
    if let item = attachedTapItem {
      item.audioMix = nil
      attachedTapItem = nil
    } else if let cur = ownerPlayer?.ref.currentItem {
      cur.audioMix = nil
    }
    ownerPlayer?.dvaSetHlsAudioOverride(false)
  }

  func cleanup() {
    let nc = NotificationCenter.default
    if let obs = routeObserver {
      nc.removeObserver(obs)
      routeObserver = nil
    }
    if let obs = interruptionObserver {
      nc.removeObserver(obs)
      interruptionObserver = nil
    }
    if let obs = mediaResetObserver {
      nc.removeObserver(obs)
      mediaResetObserver = nil
    }
    if let obs = bgObserver {
      nc.removeObserver(obs)
      bgObserver = nil
    }
    if let obs = fgObserver {
      nc.removeObserver(obs)
      fgObserver = nil
    }
    stopAllAudioHooks()
    hlsEngine = nil
  }

  private func onRouteChanged() {
    let r = (ownerPlayer?.ref.isExternalPlaybackActive == true) ? .airplay : DvaAudioOutputRoute.detectCurrent()
    dsp.updateRoute(r)
  }

  private func isItemHls(_ item: AVPlayerItem) -> (isHls: Bool, url: URL?) {
    if let vpItem = item as? VideoPlayerItem {
      let u = vpItem.videoSource.uri ?? vpItem.urlAsset.url
      if vpItem.isHls || u.absoluteString.lowercased().contains(".m3u8") {
        return (true, u)
      }
      return (false, u)
    }
    if let urlAsset = item.asset as? AVURLAsset {
      let u = urlAsset.url
      let low = u.absoluteString.lowercased()
      return (low.contains(".m3u8") || low.contains("/hls-pip/"), u)
    }
    return (false, nil)
  }

  func reapplyForCurrentItem(forceRebuild: Bool = false) {
    attachTask?.cancel()
    attachTask = nil

    guard params.enabled, let owner = ownerPlayer, let item = owner.ref.currentItem else {
      stopAllAudioHooks()
      dsp.setTelemetryMode("bypass", active: false)
      return
    }

    if owner.ref.isExternalPlaybackActive {
      dsp.updateRoute(.airplay)
      dsp.setTelemetryMode("fallback", active: false)
      return
    }

    let info = isItemHls(item)
    if info.isHls {
      // HLS path: local segment audio extractor + AVAudioEngine synced to AVPlayer
      if let prev = attachedTapItem {
        prev.audioMix = nil
        attachedTapItem = nil
      }
      guard let hlsUrl = info.url else {
        dsp.setTelemetryMode("fallback", active: false)
        return
      }
      if hlsEngine == nil {
        hlsEngine = DvaHlsAudioEngine(dsp: dsp, ownerPlayer: owner)
      }
      hlsEngine?.setVolume(owner.dvaUserVolume)
      hlsEngine?.start(hlsUrl: hlsUrl, forceRestart: forceRebuild)
      return
    }

    // MP4 / Progressive / Offline / AVMutableComposition path: native MTAudioProcessingTap
    hlsEngine?.stop()
    owner.dvaSetHlsAudioOverride(false)

    if forceRebuild {
      if let prev = attachedTapItem {
        prev.audioMix = nil
        attachedTapItem = nil
      } else {
        item.audioMix = nil
      }
    } else if attachedTapItem === item && item.audioMix != nil {
      dsp.setTelemetryMode("mp4_tap", active: true)
      return
    }

    let dspRef = self.dsp
    attachTask = Task { @MainActor [weak self] in
      guard let self, self.params.enabled, let liveItem = self.ownerPlayer?.ref.currentItem else { return }
      let tracks = (try? await liveItem.asset.loadTracks(withMediaType: .audio)) ?? []
      guard !Task.isCancelled, self.params.enabled, self.ownerPlayer?.ref.currentItem === liveItem else {
        return
      }
      if let audioTrack = tracks.first, let mix = dvaCreateAudioMix(for: audioTrack, dsp: dspRef) {
        liveItem.audioMix = mix
        self.attachedTapItem = liveItem
        dspRef.setTelemetryMode("mp4_tap", active: true)
      } else {
        dspRef.setTelemetryMode("fallback", active: false)
      }
    }
  }
}
#endif
`;

module.exports = { DVA_AUDIO_DSP_SWIFT };
