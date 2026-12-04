const fs = require('fs');
const path = require('path');
const { withDangerousMod } = require('expo/config-plugins');
const { DVA_AUDIO_DSP_SWIFT } = require('./dvaIosAudioDspSwift');

const SWIFT_PATCH_MARKER = 'DVA_NATIVE_PROXY_PATCHED_V7';
const OBJC_PATCH_MARKER = 'DVA_NATIVE_PROXY_WEBVIEW_PATCHED';
const VIDEO_MODULE_PATCH_MARKER = 'DVA_IOS_VIDEO_CONTRAST_MODULE_V5';
const VIDEO_VIEW_PATCH_MARKER = 'DVA_IOS_VIDEO_CONTRAST_VIEW_V5';
const VIDEO_PLAYER_ITEM_PATCH_MARKER = 'DVA_IOS_VIDEO_ITEM_TX3G_V3';
const VIDEO_PLAYER_AUDIO_PATCH_MARKER = 'DVA_IOS_VIDEO_PLAYER_AUDIO_V3';
const ORIENTATION_CONTROLLER_PATCH_MARKER = 'DVA_IOS_PIP_DELEGATE_FORWARD_V2';
const ORIENTATION_WRAPPER_PATCH_MARKER = 'DVA_IOS_WRAPPER_SAFE_INSETS_V1';
const VIDEO_MANAGER_PATCH_MARKER = 'DVA_IOS_VIDEO_MANAGER_PIP_V2';
const DVA_ENSURE_MEDIA_SERVERS_NOTIF = 'DvaEnsureMediaServersAliveNotification';

function applyExpoFetchModulePatch(sourceText) {
  const normalized = String(sourceText || '').replace(/\r\n/g, '\n');
  if (normalized.includes(SWIFT_PATCH_MARKER)) {
    return normalized;
  }

  const importTarget = '@preconcurrency import ExpoModulesCore';
  if (!normalized.includes(importTarget)) {
    throw new Error('Could not find @preconcurrency import ExpoModulesCore in ExpoFetchModule.swift');
  }

  const providerTarget =
    'nonisolated(unsafe) internal var urlSessionConfigurationProvider: URLSessionConfigurationProvider?';
  if (!normalized.includes(providerTarget)) {
    throw new Error('Could not find urlSessionConfigurationProvider anchor in ExpoFetchModule.swift');
  }

  const classTarget = 'public final class ExpoFetchModule: Module {\n  private lazy var urlSession = createURLSession()';
  if (!normalized.includes(classTarget)) {
    throw new Error('Could not find ExpoFetchModule class properties anchor in ExpoFetchModule.swift');
  }

  const onDestroyTarget = `    OnDestroy {\n      urlSession.invalidateAndCancel()\n    }`;
  if (!normalized.includes(onDestroyTarget)) {
    throw new Error('Could not find OnDestroy anchor in ExpoFetchModule.swift');
  }

  const createSessionTarget = `  private func createURLSession() -> URLSession {\n    let config: URLSessionConfiguration`;
  if (!normalized.includes(createSessionTarget)) {
    throw new Error('Could not find createURLSession anchor in ExpoFetchModule.swift');
  }

  const createReturnTarget = `    return URLSession(configuration: config, delegate: urlSessionDelegate, delegateQueue: nil)\n  }`;
  if (!normalized.includes(createReturnTarget)) {
    throw new Error('Could not find createURLSession return anchor in ExpoFetchModule.swift');
  }

  let updated = normalized.replace(
    importTarget,
    `// ${SWIFT_PATCH_MARKER}
@preconcurrency import ExpoModulesCore
import Foundation
import Darwin
import CommonCrypto
#if canImport(Network)
import Network
#endif
#if os(iOS) && canImport(WebKit)
import WebKit
#endif
#if os(iOS) && canImport(UIKit)
import UIKit
#endif
#if os(iOS) && canImport(AVFoundation)
import AVFoundation
#endif
#if os(iOS) && canImport(AuthenticationServices)
import AuthenticationServices
#endif
#if os(iOS) && canImport(UserNotifications)
import UserNotifications
#endif
#if os(iOS) && canImport(BackgroundTasks)
import BackgroundTasks
#endif`
  );

  updated = updated.replace(
    providerTarget,
    () => `${providerTarget}

private struct DvaProxySpec: Sendable {
  let host: String
  let port: UInt16
  let username: String
  let password: String
}

private let dvaProxyStateLock = NSLock()
nonisolated(unsafe) private var dvaSharedProxySpec: DvaProxySpec? = nil

private func dvaSetSharedProxySpec(_ spec: DvaProxySpec?) {
  dvaProxyStateLock.lock()
  dvaSharedProxySpec = spec
  dvaProxyStateLock.unlock()
}

private func dvaGetSharedProxySpec() -> DvaProxySpec? {
  dvaProxyStateLock.lock()
  let spec = dvaSharedProxySpec
  dvaProxyStateLock.unlock()
  return spec
}

private func dvaConfigureSocketNoSigPipe(_ fd: Int32) {
  var one: Int32 = 1
  _ = Darwin.setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &one, socklen_t(MemoryLayout<Int32>.size))
}

private func dvaSetSocketTimeouts(_ fd: Int32, seconds: Int) {
  var tv = timeval(tv_sec: seconds, tv_usec: 0)
  _ = Darwin.setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))
  _ = Darwin.setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))
}

private func dvaWriteAll(_ fd: Int32, _ bytes: [UInt8]) -> Bool {
  if bytes.isEmpty {
    return true
  }
  return bytes.withUnsafeBytes { rawBuf in
    guard let base = rawBuf.baseAddress else {
      return false
    }
    var sent = 0
    let total = rawBuf.count
    while sent < total {
      let n = Darwin.send(fd, base.advanced(by: sent), total - sent, 0)
      if n < 0 {
        if errno == EINTR {
          continue
        }
        return false
      }
      if n == 0 {
        return false
      }
      sent += n
    }
    return true
  }
}

private func dvaConnectUpstream(host: String, port: UInt16, timeoutMs: Int32) -> Int32 {
  var hints = addrinfo()
  hints.ai_family = AF_UNSPEC
  hints.ai_socktype = SOCK_STREAM
  hints.ai_protocol = IPPROTO_TCP

  var res: UnsafeMutablePointer<addrinfo>? = nil
  let portStr = String(port)
  let status = host.withCString { hostCStr in
    portStr.withCString { portCStr in
      getaddrinfo(hostCStr, portCStr, &hints, &res)
    }
  }
  if status != 0 || res == nil {
    return -1
  }
  defer {
    freeaddrinfo(res)
  }

  var ptr = res
  while let info = ptr {
    let fd = Darwin.socket(info.pointee.ai_family, info.pointee.ai_socktype, info.pointee.ai_protocol)
    if fd >= 0 {
      dvaConfigureSocketNoSigPipe(fd)
      let flags = Darwin.fcntl(fd, F_GETFL, 0)
      _ = Darwin.fcntl(fd, F_SETFL, flags | O_NONBLOCK)

      let cRes = Darwin.connect(fd, info.pointee.ai_addr, info.pointee.ai_addrlen)
      var connected = false
      if cRes == 0 {
        connected = true
      } else if errno == EINPROGRESS {
        var pfd = pollfd(fd: fd, events: Int16(POLLOUT), revents: 0)
        let pRes = Darwin.poll(&pfd, 1, timeoutMs)
        if pRes > 0 && (pfd.revents & Int16(POLLOUT)) != 0 {
          var soErr: Int32 = 0
          var soLen = socklen_t(MemoryLayout<Int32>.size)
          if Darwin.getsockopt(fd, SOL_SOCKET, SO_ERROR, &soErr, &soLen) == 0 && soErr == 0 {
            connected = true
          }
        }
      }

      if connected {
        _ = Darwin.fcntl(fd, F_SETFL, flags)
        dvaSetSocketTimeouts(fd, seconds: 60)
        return fd
      }
      _ = Darwin.close(fd)
    }
    ptr = info.pointee.ai_next
  }
  return -1
}

private func dvaHandleRelayClient(
  clientFd: Int32,
  upstreamSpec: DvaProxySpec,
  onAuthFail: @escaping @Sendable () -> Void
) {
  dvaConfigureSocketNoSigPipe(clientFd)
  dvaSetSocketTimeouts(clientFd, seconds: 15)

  var reqBuf = [UInt8]()
  reqBuf.reserveCapacity(1024)
  var temp = [UInt8](repeating: 0, count: 2048)
  var headerEndIndex: Int? = nil

  while reqBuf.count < 16384 {
    let n = temp.withUnsafeMutableBytes { rawBuf -> Int in
      guard let base = rawBuf.baseAddress else { return -1 }
      return Darwin.recv(clientFd, base, rawBuf.count, 0)
    }
    if n < 0 {
      if errno == EINTR { continue }
      _ = Darwin.close(clientFd)
      return
    }
    if n == 0 {
      _ = Darwin.close(clientFd)
      return
    }
    reqBuf.append(contentsOf: temp[0..<n])
    if reqBuf.count >= 4 {
      for i in 0...(reqBuf.count - 4) {
        if reqBuf[i] == 13 && reqBuf[i + 1] == 10 && reqBuf[i + 2] == 13 && reqBuf[i + 3] == 10 {
          headerEndIndex = i
          break
        }
      }
    }
    if headerEndIndex != nil {
      break
    }
  }

  guard let endIdx = headerEndIndex else {
    _ = Darwin.close(clientFd)
    return
  }

  let headerBytes = Array(reqBuf[0..<endIdx])
  let bodyRemainder = Array(reqBuf[(endIdx + 4)..<reqBuf.count])
  var headerStr = String(decoding: headerBytes, as: UTF8.self)

  if !upstreamSpec.username.isEmpty || !upstreamSpec.password.isEmpty {
    let credData = Data("\\(upstreamSpec.username):\\(upstreamSpec.password)".utf8)
    let credB64 = credData.base64EncodedString()
    if headerStr.range(of: "Proxy-Authorization:", options: .caseInsensitive) == nil {
      headerStr += "\\r\\nProxy-Authorization: Basic \\(credB64)"
    }
  }
  if headerStr.range(of: "Proxy-Connection:", options: .caseInsensitive) == nil {
    headerStr += "\\r\\nProxy-Connection: Keep-Alive"
  }
  headerStr += "\\r\\n\\r\\n"
  var outboundInitial = Array(headerStr.utf8)
  if !bodyRemainder.isEmpty {
    outboundInitial.append(contentsOf: bodyRemainder)
  }

  let upstreamFd = dvaConnectUpstream(host: upstreamSpec.host, port: upstreamSpec.port, timeoutMs: 7000)
  if upstreamFd < 0 {
    let errResp = Array("HTTP/1.1 502 Bad Gateway\\r\\nConnection: close\\r\\nContent-Length: 0\\r\\n\\r\\n".utf8)
    _ = dvaWriteAll(clientFd, errResp)
    _ = Darwin.close(clientFd)
    return
  }

  if !dvaWriteAll(upstreamFd, outboundInitial) {
    _ = Darwin.close(upstreamFd)
    _ = Darwin.close(clientFd)
    return
  }

  var firstResp = [UInt8](repeating: 0, count: 4096)
  let firstN = firstResp.withUnsafeMutableBytes { rawBuf -> Int in
    guard let base = rawBuf.baseAddress else { return -1 }
    return Darwin.recv(upstreamFd, base, rawBuf.count, 0)
  }
  if firstN <= 0 {
    _ = Darwin.close(upstreamFd)
    _ = Darwin.close(clientFd)
    return
  }

  let firstChunk = Array(firstResp[0..<firstN])
  let prefixStr = String(decoding: firstChunk.prefix(32), as: UTF8.self)
  if prefixStr.hasPrefix("HTTP/1.0 407") || prefixStr.hasPrefix("HTTP/1.1 407") {
    onAuthFail()
    let forbiddenResp = Array("HTTP/1.1 502 Bad Gateway\\r\\nConnection: close\\r\\nContent-Length: 0\\r\\n\\r\\n".utf8)
    _ = dvaWriteAll(clientFd, forbiddenResp)
    _ = Darwin.close(upstreamFd)
    _ = Darwin.close(clientFd)
    return
  }

  if !dvaWriteAll(clientFd, firstChunk) {
    _ = Darwin.close(upstreamFd)
    _ = Darwin.close(clientFd)
    return
  }

  dvaSetSocketTimeouts(clientFd, seconds: 120)
  dvaSetSocketTimeouts(upstreamFd, seconds: 120)

  let group = DispatchGroup()
  group.enter()
  DispatchQueue.global(qos: .userInitiated).async {
    var buf = [UInt8](repeating: 0, count: 16384)
    while true {
      let r = buf.withUnsafeMutableBytes { rawBuf -> Int in
        guard let base = rawBuf.baseAddress else { return -1 }
        return Darwin.recv(clientFd, base, rawBuf.count, 0)
      }
      if r < 0 {
        if errno == EINTR { continue }
        break
      }
      if r == 0 { break }
      if !dvaWriteAll(upstreamFd, Array(buf[0..<r])) {
        break
      }
    }
    _ = Darwin.shutdown(upstreamFd, SHUT_WR)
    group.leave()
  }

  var uBuf = [UInt8](repeating: 0, count: 16384)
  while true {
    let r = uBuf.withUnsafeMutableBytes { rawBuf -> Int in
      guard let base = rawBuf.baseAddress else { return -1 }
      return Darwin.recv(upstreamFd, base, rawBuf.count, 0)
    }
    if r < 0 {
      if errno == EINTR { continue }
      break
    }
    if r == 0 { break }
    if !dvaWriteAll(clientFd, Array(uBuf[0..<r])) {
      break
    }
  }
  _ = Darwin.shutdown(clientFd, SHUT_RDWR)
  _ = Darwin.shutdown(upstreamFd, SHUT_RDWR)
  group.wait()
  _ = Darwin.close(clientFd)
  _ = Darwin.close(upstreamFd)
}

private func dvaBindLoopbackListenSocket(preferredPort: UInt16) -> (fd: Int32, port: UInt16)? {
  let attemptBind = { (reqPort: UInt16) -> (fd: Int32, port: UInt16)? in
    let fd = Darwin.socket(AF_INET, SOCK_STREAM, IPPROTO_TCP)
    if fd < 0 {
      return nil
    }
    dvaConfigureSocketNoSigPipe(fd)
    var reuse: Int32 = 1
    _ = Darwin.setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &reuse, socklen_t(MemoryLayout<Int32>.size))
    _ = Darwin.setsockopt(fd, SOL_SOCKET, SO_REUSEPORT, &reuse, socklen_t(MemoryLayout<Int32>.size))

    var addr = sockaddr_in()
    addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
    addr.sin_family = sa_family_t(AF_INET)
    addr.sin_port = reqPort.bigEndian
    addr.sin_addr.s_addr = inet_addr("127.0.0.1")

    let bindRes = withUnsafePointer(to: &addr) {
      $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
        Darwin.bind(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
      }
    }
    if bindRes != 0 || Darwin.listen(fd, 128) != 0 {
      _ = Darwin.close(fd)
      return nil
    }

    var boundAddr = sockaddr_in()
    var boundLen = socklen_t(MemoryLayout<sockaddr_in>.size)
    let nameRes = withUnsafeMutablePointer(to: &boundAddr) {
      $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
        Darwin.getsockname(fd, $0, &boundLen)
      }
    }
    if nameRes != 0 {
      _ = Darwin.close(fd)
      return nil
    }
    let actualPort = UInt16(bigEndian: boundAddr.sin_port)
    if actualPort == 0 {
      _ = Darwin.close(fd)
      return nil
    }
    return (fd, actualPort)
  }

  if preferredPort > 0, let exact = attemptBind(preferredPort) {
    return exact
  }
  return attemptBind(0)
}

private func dvaProbeLoopbackPortConnectable(_ port: UInt16) -> Bool {
  guard port > 0 else { return false }
  let fd = Darwin.socket(AF_INET, SOCK_STREAM, IPPROTO_TCP)
  if fd < 0 { return false }
  defer { _ = Darwin.close(fd) }
  dvaConfigureSocketNoSigPipe(fd)
  let flags = Darwin.fcntl(fd, F_GETFL, 0)
  if flags >= 0 {
    _ = Darwin.fcntl(fd, F_SETFL, flags | O_NONBLOCK)
  }
  var addr = sockaddr_in()
  addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
  addr.sin_family = sa_family_t(AF_INET)
  addr.sin_port = port.bigEndian
  addr.sin_addr.s_addr = inet_addr("127.0.0.1")
  let res = withUnsafePointer(to: &addr) {
    $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
      Darwin.connect(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
    }
  }
  if res == 0 {
    return true
  }
  if errno != EINPROGRESS {
    return false
  }
  var pfd = pollfd(fd: fd, events: Int16(POLLOUT), revents: 0)
  let pRes = Darwin.poll(&pfd, 1, 80)
  if pRes <= 0 {
    return false
  }
  var soErr: Int32 = 0
  var soLen = socklen_t(MemoryLayout<Int32>.size)
  return Darwin.getsockopt(fd, SOL_SOCKET, SO_ERROR, &soErr, &soLen) == 0 && soErr == 0
}

/**
 * In-app loopback HTTP CONNECT relay on 127.0.0.1:<localPort>.
 * Automatically injects "Proxy-Authorization: Basic ..." upfront on the first CONNECT/HTTP
 * packet sent to the upstream proxy and converts any upstream 407 into 502 so iOS
 * URLSession and WKWebView NEVER pop up a system proxy password alert dialog.
 */
private final class DvaLocalProxyRelay: @unchecked Sendable {
  private static let acceptQueue = DispatchQueue(
    label: "com.dangvietanh.dvaplay.proxyrelay.accept",
    qos: .userInitiated,
    attributes: .concurrent
  )
  private static let clientQueue = DispatchQueue(
    label: "com.dangvietanh.dvaplay.proxyrelay.client",
    qos: .userInitiated,
    attributes: .concurrent
  )

  let upstreamSpec: DvaProxySpec
  private var _localPort: UInt16 = 0
  private var listenFd: Int32 = -1
  private let lock = NSLock()
  private var stopped = false
  private var acceptRunning = false
  private var _sawAuthFailure = false
  private var fgObserverTokens: [NSObjectProtocol] = []

  var localPort: UInt16 {
    lock.lock()
    defer { lock.unlock() }
    return _localPort
  }

  var sawAuthFailure: Bool {
    lock.lock()
    defer { lock.unlock() }
    return _sawAuthFailure
  }

  var localProxySpec: DvaProxySpec {
    return DvaProxySpec(host: "127.0.0.1", port: localPort, username: "", password: "")
  }

  init?(upstreamSpec: DvaProxySpec) {
    self.upstreamSpec = upstreamSpec
    guard ensureListening() else {
      return nil
    }
#if os(iOS) && canImport(UIKit)
    let nc = NotificationCenter.default
    let t1 = nc.addObserver(
      forName: UIApplication.willEnterForegroundNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      _ = self?.ensureListening()
    }
    let t2 = nc.addObserver(
      forName: UIApplication.didBecomeActiveNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      _ = self?.ensureListening()
    }
    self.fgObserverTokens = [t1, t2]
#endif
  }

  @discardableResult
  func ensureListening() -> Bool {
    lock.lock()
    if stopped {
      lock.unlock()
      return false
    }
    if acceptRunning && listenFd >= 0 && _localPort > 0 {
      var soErr: Int32 = 0
      var soLen = socklen_t(MemoryLayout<Int32>.size)
      if Darwin.getsockopt(listenFd, SOL_SOCKET, SO_ERROR, &soErr, &soLen) == 0 && soErr == 0 {
        lock.unlock()
        return true
      }
    }
    let staleFd = listenFd
    listenFd = -1
    acceptRunning = false
    let prevPort = _localPort
    lock.unlock()

    if staleFd >= 0 {
      _ = Darwin.shutdown(staleFd, SHUT_RDWR)
      _ = Darwin.close(staleFd)
    }

    guard let bound = dvaBindLoopbackListenSocket(preferredPort: prevPort) else {
      return false
    }

    lock.lock()
    if stopped {
      lock.unlock()
      _ = Darwin.close(bound.fd)
      return false
    }
    listenFd = bound.fd
    let portChanged = prevPort > 0 && bound.port != prevPort
    _localPort = bound.port
    acceptRunning = true
    lock.unlock()

    if portChanged {
      let updatedSpec = DvaProxySpec(host: "127.0.0.1", port: bound.port, username: "", password: "")
      if let curShared = dvaGetSharedProxySpec(), curShared.host == "127.0.0.1" && curShared.port == prevPort {
        dvaSetSharedProxySpec(updatedSpec)
      }
    }

    let specCopy = upstreamSpec
    let activeFd = bound.fd
    Self.acceptQueue.async { [weak self] in
      while true {
        let cFd = Darwin.accept(activeFd, nil, nil)
        if cFd < 0 {
          if errno == EINTR { continue }
          break
        }
        guard let strongSelf = self, !strongSelf.isStopped else {
          _ = Darwin.close(cFd)
          break
        }
        Self.clientQueue.async {
          dvaHandleRelayClient(clientFd: cFd, upstreamSpec: specCopy) {
            strongSelf.markAuthFailure()
          }
        }
      }
      self?.handleAcceptExited(exitedFd: activeFd)
    }
    return true
  }

  private func handleAcceptExited(exitedFd: Int32) {
    lock.lock()
    if listenFd == exitedFd {
      listenFd = -1
      acceptRunning = false
      _ = Darwin.shutdown(exitedFd, SHUT_RDWR)
      _ = Darwin.close(exitedFd)
    }
    let shouldHeal = !stopped
    lock.unlock()

    if shouldHeal {
      DispatchQueue.global(qos: .userInitiated).asyncAfter(deadline: .now() + 0.05) { [weak self] in
        guard let self, !self.isStopped else { return }
        _ = self.ensureListening()
      }
    }
  }

  private var isStopped: Bool {
    lock.lock()
    defer { lock.unlock() }
    return stopped
  }

  private func markAuthFailure() {
    lock.lock()
    _sawAuthFailure = true
    lock.unlock()
  }

  func stop() {
    lock.lock()
    if stopped {
      lock.unlock()
      return
    }
    stopped = true
    acceptRunning = false
    let fd = listenFd
    listenFd = -1
    let tokens = fgObserverTokens
    fgObserverTokens = []
    lock.unlock()
    for t in tokens {
      NotificationCenter.default.removeObserver(t)
    }
    if fd >= 0 {
      _ = Darwin.shutdown(fd, SHUT_RDWR)
      _ = Darwin.close(fd)
    }
  }

  deinit {
    stop()
  }
}

private func dvaMimeTypeForExtension(_ ext: String) -> String {
  switch ext.lowercased() {
  case "m3u8":
    return "application/vnd.apple.mpegurl"
  case "ts":
    return "video/mp2t"
  case "m4s":
    return "video/iso.segment"
  case "mp4":
    return "video/mp4"
  case "vtt", "webvtt":
    return "text/vtt"
  case "jpg", "jpeg":
    return "image/jpeg"
  case "png":
    return "image/png"
  case "webp":
    return "image/webp"
  case "key":
    return "application/octet-stream"
  default:
    return "application/octet-stream"
  }
}

private func dvaSendHttpText(
  clientFd: Int32,
  statusLine: String,
  body: String = "",
  contentType: String = "text/plain; charset=utf-8",
  extraHeaders: [String] = [],
  headOnly: Bool = false
) {
  let bodyBytes = Array(body.utf8)
  var lines = [
    "HTTP/1.1 \\(statusLine)",
    "Access-Control-Allow-Origin: *",
    "Access-Control-Allow-Methods: GET, HEAD, OPTIONS",
    "Access-Control-Allow-Headers: Range, Origin, Content-Type, Accept",
    "Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges",
    "Accept-Ranges: bytes",
    "Cache-Control: no-cache",
    "Content-Type: \\(contentType)",
    "Content-Length: \\(bodyBytes.count)",
    "Connection: close"
  ]
  if !extraHeaders.isEmpty {
    lines.append(contentsOf: extraHeaders)
  }
  var payload = Array((lines.joined(separator: "\\r\\n") + "\\r\\n\\r\\n").utf8)
  if !headOnly && !bodyBytes.isEmpty {
    payload.append(contentsOf: bodyBytes)
  }
  _ = dvaWriteAll(clientFd, payload)
}

private func dvaParseQueryParams(_ rawTarget: String) -> [String: String] {
  var result: [String: String] = [:]
  let parts = rawTarget.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false)
  guard parts.count == 2 else { return result }
  for pair in parts[1].split(separator: "&", omittingEmptySubsequences: true) {
    let kv = pair.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
    let rawKey = String(kv[0])
    let rawVal = kv.count > 1 ? String(kv[1]) : ""
    let key = rawKey.removingPercentEncoding ?? rawKey
    let val = rawVal.removingPercentEncoding ?? rawVal
    if !key.isEmpty {
      result[key] = val
    }
  }
  return result
}

private func dvaExtractFirstTsPts(_ data: Data) -> UInt64? {
  let bytes = [UInt8](data)
  let count = bytes.count
  guard count >= 24 else { return nil }
  var minVideoPts: UInt64? = nil
  var minAudioPts: UInt64? = nil
  var packetsChecked = 0
  var i = 0
  while i <= count - 188 {
    if bytes[i] == 0x47 {
      let nextOk = (i + 188 >= count) || (bytes[i + 188] == 0x47)
      if nextOk {
        let pusi = (bytes[i + 1] & 0x40) != 0
        if pusi {
          let afc = (bytes[i + 3] >> 4) & 0x03
          var off = i + 4
          if afc == 2 || afc == 3 {
            if off < i + 188 {
              let adLen = Int(bytes[off])
              off += 1 + adLen
            }
          }
          if (afc == 1 || afc == 3), off + 14 <= i + 188 {
            if bytes[off] == 0x00 && bytes[off + 1] == 0x00 && bytes[off + 2] == 0x01 {
              let streamId = bytes[off + 3]
              if streamId >= 0xC0 && streamId <= 0xEF {
                let flags2 = bytes[off + 7]
                let ptsFlag = (flags2 & 0x80) != 0
                let hdrLen = Int(bytes[off + 8])
                if ptsFlag && hdrLen >= 5 && off + 14 <= i + 188 {
                  let p0 = UInt64((bytes[off + 9] >> 1) & 0x07) << 30
                  let p1 = UInt64(bytes[off + 10]) << 22
                  let p2 = UInt64((bytes[off + 11] >> 1) & 0x7F) << 15
                  let p3 = UInt64(bytes[off + 12]) << 7
                  let p4 = UInt64((bytes[off + 13] >> 1) & 0x7F)
                  let pts = p0 | p1 | p2 | p3 | p4
                  if streamId >= 0xE0 {
                    if let cur = minVideoPts {
                      if pts < cur { minVideoPts = pts }
                    } else {
                      minVideoPts = pts
                    }
                  } else {
                    if let cur = minAudioPts {
                      if pts < cur { minAudioPts = pts }
                    } else {
                      minAudioPts = pts
                    }
                  }
                  packetsChecked += 1
                  if packetsChecked >= 60, let v = minVideoPts {
                    return v
                  }
                }
              }
            }
          }
        }
        i += 188
        continue
      }
    }
    i += 1
  }
  return minVideoPts ?? minAudioPts
}

private func dvaSanitizeVttTimestamp(_ token: String) -> String {
  var t = token.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: ",", with: ".")
  if let dotIdx = t.firstIndex(of: ".") {
    let before = String(t[..<dotIdx])
    let after = String(t[t.index(after: dotIdx)...])
    let ms = String(after.prefix(3)).padding(toLength: 3, withPad: "0", startingAt: 0)
    t = "\\(before).\\(ms)"
  } else {
    t += ".000"
  }
  let parts = t.split(separator: ":")
  if parts.count == 2 {
    return "00:" + t
  }
  return t
}

private func dvaSanitizeVttCueLine(_ line: String) -> String {
  guard let arrowRange = line.range(of: "-->") else {
    return line.replacingOccurrences(of: "<[^>]+>", with: "", options: .regularExpression)
  }
  let rawStart = String(line[..<arrowRange.lowerBound]).trimmingCharacters(in: .whitespacesAndNewlines)
  let rawAfter = String(line[arrowRange.upperBound...]).trimmingCharacters(in: .whitespacesAndNewlines)
  let endToken = rawAfter.split(whereSeparator: { $0.isWhitespace }).first.map(String.init) ?? rawAfter
  let cleanStart = dvaSanitizeVttTimestamp(rawStart)
  let cleanEnd = dvaSanitizeVttTimestamp(endToken)
  return "\\(cleanStart) --> \\(cleanEnd)"
}

private func dvaNormalizeHlsVtt(_ rawText: String, mpegtsPts: UInt64) -> String {
  var s = rawText
  if s.hasPrefix("\\u{FEFF}") {
    s.removeFirst()
  }
  s = s.replacingOccurrences(of: "\\r\\n", with: "\\n").replacingOccurrences(of: "\\r", with: "\\n")
  let rawLines = s.components(separatedBy: "\\n")
  var blocks: [[String]] = []
  var curBlock: [String] = []

  for line in rawLines {
    let trimmed = line.trimmingCharacters(in: .whitespaces)
    if trimmed.isEmpty {
      if !curBlock.isEmpty {
        blocks.append(curBlock)
        curBlock = []
      }
    } else {
      curBlock.append(line)
    }
  }
  if !curBlock.isEmpty {
    blocks.append(curBlock)
  }

  var cueStrings: [String] = []
  for blk in blocks {
    let firstUpper = (blk.first ?? "").trimmingCharacters(in: .whitespaces).uppercased()
    if firstUpper.hasPrefix("WEBVTT") || firstUpper.hasPrefix("STYLE") || firstUpper.hasPrefix("REGION") || firstUpper.hasPrefix("NOTE") || firstUpper.hasPrefix("X-TIMESTAMP-MAP") {
      continue
    }
    var timingIdx: Int? = nil
    for (idx, l) in blk.enumerated() {
      if l.contains("-->") {
        timingIdx = idx
        break
      }
    }
    guard let tIdx = timingIdx else { continue }
    let timingLine = dvaSanitizeVttCueLine(blk[tIdx])
    let textLines = blk[(tIdx + 1)...].map { dvaSanitizeVttCueLine($0) }.filter { !$0.trimmingCharacters(in: .whitespaces).isEmpty }
    guard !textLines.isEmpty else { continue }
    cueStrings.append(([timingLine] + textLines).joined(separator: "\\n"))
  }

  var out = "WEBVTT\\nX-TIMESTAMP-MAP=LOCAL:00:00:00.000,MPEGTS:\\(mpegtsPts)\\n\\n"
  if !cueStrings.isEmpty {
    out += cueStrings.joined(separator: "\\n\\n") + "\\n"
  }
  return out
}

private func dvaMakeSafeURL(_ raw: String) -> URL? {
  let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
  guard !trimmed.isEmpty else { return nil }
  if let direct = URL(string: trimmed) {
    return direct
  }
  var allowed = CharacterSet.urlQueryAllowed
  allowed.insert(charactersIn: ":/?#[]@!$&'()*+,;=%")
  if let encoded = trimmed.addingPercentEncoding(withAllowedCharacters: allowed),
     let url = URL(string: encoded) {
    return url
  }
  return nil
}

private func dvaResolveRelativeUrl(_ ref: String, base: URL) -> String {
  if let resolved = URL(string: ref, relativeTo: base)?.absoluteURL.absoluteString {
    return resolved
  }
  if let encoded = dvaMakeSafeURL(ref)?.absoluteString {
    return encoded
  }
  return ref
}

private func dvaPercentEncodeQueryVal(_ val: String) -> String {
  var allowed = CharacterSet.alphanumerics
  allowed.insert(charactersIn: "-._~")
  return val.addingPercentEncoding(withAllowedCharacters: allowed) ?? val
}

private func dvaFetchRemoteSync(urlStr: String, rangeBytes: String? = nil, timeoutSec: TimeInterval = 5.0) -> (status: Int, finalUrl: String?, data: Data?) {
  guard let url = dvaMakeSafeURL(urlStr) else {
    return (0, nil, nil)
  }
  let config = URLSessionConfiguration.ephemeral
  config.requestCachePolicy = .reloadIgnoringLocalAndRemoteCacheData
  config.urlCache = nil
  config.timeoutIntervalForRequest = timeoutSec
  config.timeoutIntervalForResource = timeoutSec + 1.0
#if canImport(Network)
  if #available(iOS 17.0, macOS 14.0, tvOS 17.0, *) {
    if let spec = dvaGetSharedProxySpec(), let proxyConfig = dvaMakeProxyConfiguration(spec) {
      config.proxyConfigurations = [proxyConfig]
    }
  }
#endif
  var req = URLRequest(url: url)
  req.timeoutInterval = timeoutSec
  req.setValue("https://dangvietanh.com/", forHTTPHeaderField: "Referer")
  req.setValue("https://dangvietanh.com", forHTTPHeaderField: "Origin")
  req.setValue("*/*", forHTTPHeaderField: "Accept")
  req.setValue("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1", forHTTPHeaderField: "User-Agent")
  if let rangeBytes, !rangeBytes.isEmpty {
    req.setValue(rangeBytes, forHTTPHeaderField: "Range")
  }
  let session = URLSession(configuration: config)
  let sem = DispatchSemaphore(value: 0)
  var outStatus = 0
  var outFinalUrl: String? = urlStr
  var outData: Data? = nil
  let task = session.dataTask(with: req) { data, response, _ in
    if let httpResp = response as? HTTPURLResponse {
      outStatus = httpResp.statusCode
      outFinalUrl = httpResp.url?.absoluteString ?? urlStr
    }
    outData = data
    sem.signal()
  }
  task.resume()
  _ = sem.wait(timeout: .now() + timeoutSec + 1.0)
  session.finishTasksAndInvalidate()
  return (outStatus, outFinalUrl, outData)
}

private struct DvaServerPipCue: Decodable, Sendable {
  let s: Double
  let e: Double
  let t: String
  let top: Int?
  var isTop: Bool { (top ?? 0) != 0 }
}

private let dvaServerPipCuesLock = NSLock()
nonisolated(unsafe) private var dvaServerPipCues: [DvaServerPipCue] = []
nonisolated(unsafe) private var dvaServerPipCuesByUrl: [String: [DvaServerPipCue]] = [:]

private func dvaWritePipCuesJsonToTemp(_ trimmedJson: String, urlKey: String?) {
  let dir = FileManager.default.temporaryDirectory.appendingPathComponent("dva_pip_cues", isDirectory: true)
  try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
  let name = (urlKey != nil && !urlKey!.isEmpty) ? "\\(dvaStableSessionId(urlKey!)).json" : "active.json"
  let target = dir.appendingPathComponent(name)
  if trimmedJson.isEmpty {
    try? FileManager.default.removeItem(at: target)
    return
  }
  if let data = trimmedJson.data(using: .utf8) {
    try? data.write(to: target, options: .atomic)
  }
}

private func dvaIsWatermarkCueText(_ text: String) -> Bool {
  let lower = text.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
  if lower.isEmpty { return false }
  if !lower.contains("đặng việt anh") { return false }
  return (lower.contains("[") && lower.contains("]")) || lower == "đặng việt anh"
}

private func dvaRedistributeWatermarkCues(_ cues: [DvaServerPipCue], durationSec: Double) -> [DvaServerPipCue] {
  if cues.isEmpty { return cues }
  var watermarks: [DvaServerPipCue] = []
  var regulars: [DvaServerPipCue] = []
  var maxRegEnd = 0.0
  for c in cues {
    if dvaIsWatermarkCueText(c.t) {
      watermarks.append(c)
    } else {
      regulars.append(c)
      if c.e > maxRegEnd { maxRegEnd = c.e }
    }
  }
  if watermarks.isEmpty { return cues }
  let targetDur = durationSec > 30.0 ? durationSec : (maxRegEnd > 30.0 ? maxRegEnd + 15.0 : 0.0)
  if targetDur <= 30.0 { return cues }
  let exceeds = watermarks.contains { $0.e > targetDur - 1.0 || $0.s >= targetDur - 2.0 }
  if !exceeds { return cues }

  var result: [DvaServerPipCue] = []
  let introDur = min(10.0, max(4.0, targetDur * 0.12))
  result.append(DvaServerPipCue(s: 0.0, e: (introDur * 100.0).rounded() / 100.0, t: watermarks[0].t, top: 1))
  let restCount = watermarks.count - 1
  let usableCount = min(restCount, max(0, Int(floor((targetDur - 18.0) / 12.0))))
  if usableCount > 0 {
    let span = targetDur - 20.0
    let step = span / Double(usableCount)
    for k in 0..<usableCount {
      let center = 14.0 + (Double(k) + 0.5) * step
      let s = (max(12.0, center - 2.0) * 100.0).rounded() / 100.0
      let e = (min(targetDur - 2.0, s + 4.0) * 100.0).rounded() / 100.0
      if e > s + 0.5 {
        let src = watermarks[min(watermarks.count - 1, 1 + k)]
        result.append(DvaServerPipCue(s: s, e: e, t: src.t, top: 1))
      }
    }
  }
  result.append(contentsOf: regulars)
  return result.sorted { $0.s < $1.s }
}

private func dvaSetServerPipCues(json: String) {
  let trimmed = json.trimmingCharacters(in: .whitespacesAndNewlines)
  dvaWritePipCuesJsonToTemp(trimmed, urlKey: nil)
  if trimmed.isEmpty {
    dvaServerPipCuesLock.lock()
    dvaServerPipCues = []
    dvaServerPipCuesLock.unlock()
    return
  }
  guard let data = trimmed.data(using: .utf8),
        let decoded = try? JSONDecoder().decode([DvaServerPipCue].self, from: data) else {
    return
  }
  let sorted = decoded.filter { !$0.t.isEmpty && $0.e > $0.s }.sorted { $0.s < $1.s }
  dvaServerPipCuesLock.lock()
  dvaServerPipCues = sorted
  dvaServerPipCuesLock.unlock()
}

private func dvaSetServerPipCuesForUrl(url: String, json: String) {
  let cleanUrl = url.trimmingCharacters(in: .whitespacesAndNewlines)
  guard !cleanUrl.isEmpty else { return }
  let trimmed = json.trimmingCharacters(in: .whitespacesAndNewlines)
  dvaWritePipCuesJsonToTemp(trimmed, urlKey: cleanUrl)
  if trimmed.isEmpty {
    dvaServerPipCuesLock.lock()
    dvaServerPipCuesByUrl.removeValue(forKey: cleanUrl)
    dvaServerPipCuesLock.unlock()
    return
  }
  guard let data = trimmed.data(using: .utf8),
        let decoded = try? JSONDecoder().decode([DvaServerPipCue].self, from: data) else {
    return
  }
  let sorted = decoded.filter { !$0.t.isEmpty && $0.e > $0.s }.sorted { $0.s < $1.s }
  dvaServerPipCuesLock.lock()
  if dvaServerPipCuesByUrl.count >= 8 {
    dvaServerPipCuesByUrl.removeAll()
  }
  dvaServerPipCuesByUrl[cleanUrl] = sorted
  dvaServerPipCuesLock.unlock()
}

private func dvaGetServerPipCuesSnapshot(forUrl urlStr: String? = nil) -> [DvaServerPipCue] {
  dvaServerPipCuesLock.lock()
  defer { dvaServerPipCuesLock.unlock() }
  if let raw = urlStr?.trimmingCharacters(in: .whitespacesAndNewlines),
     !raw.isEmpty,
     let matched = dvaServerPipCuesByUrl[raw],
     !matched.isEmpty {
    return matched
  }
  return dvaServerPipCues
}

private func dvaParseVttTimestampSec(_ raw: String) -> Double? {
  let clean = raw.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: ",", with: ".")
  let parts = clean.split(separator: ":")
  if parts.count == 3 {
    guard let h = Double(parts[0]), let m = Double(parts[1]), let s = Double(parts[2]),
          h >= 0, m >= 0, s >= 0, s < 60.0 else { return nil }
    return h * 3600.0 + m * 60.0 + s
  }
  if parts.count == 2 {
    guard let m = Double(parts[0]), let s = Double(parts[1]),
          m >= 0, s >= 0, s < 60.0 else { return nil }
    return m * 60.0 + s
  }
  return nil
}

private func dvaParseVttTextToCues(_ rawText: String, targetDurationSec: Double = 0.0) -> [DvaServerPipCue] {
  var s = rawText
  if s.hasPrefix("\\u{FEFF}") {
    s.removeFirst()
  }
  s = s.replacingOccurrences(of: "\\r\\n", with: "\\n").replacingOccurrences(of: "\\r", with: "\\n")
  s = s.replacingOccurrences(of: "WEBVTT", with: "\\n\\nWEBVTT\\n\\n", options: .caseInsensitive)
  let rawLines = s.components(separatedBy: "\\n")
  var blocks: [[String]] = []
  var curBlock: [String] = []
  for line in rawLines {
    if line.trimmingCharacters(in: .whitespaces).isEmpty {
      if !curBlock.isEmpty {
        blocks.append(curBlock)
        curBlock = []
      }
    } else {
      curBlock.append(line)
    }
  }
  if !curBlock.isEmpty {
    blocks.append(curBlock)
  }

  var cues: [DvaServerPipCue] = []
  for blk in blocks {
    let firstUpper = (blk.first ?? "").trimmingCharacters(in: .whitespaces).uppercased()
    if firstUpper.hasPrefix("WEBVTT") || firstUpper.hasPrefix("STYLE") || firstUpper.hasPrefix("REGION") || firstUpper.hasPrefix("NOTE") || firstUpper.hasPrefix("X-TIMESTAMP-MAP") {
      continue
    }
    guard let tIdx = blk.firstIndex(where: { $0.contains("-->") }) else { continue }
    let line = blk[tIdx]
    let lowerLine = line.lowercased()
    let isTopLine = lowerLine.contains("line:2%") || lowerLine.contains("line:4%")
    guard let arrowRange = line.range(of: "-->") else { continue }
    let startRaw = String(line[..<arrowRange.lowerBound]).trimmingCharacters(in: .whitespacesAndNewlines)
    let afterRaw = String(line[arrowRange.upperBound...]).trimmingCharacters(in: .whitespacesAndNewlines)
    let endRaw = afterRaw.split(whereSeparator: { $0.isWhitespace }).first.map(String.init) ?? afterRaw
    guard let startSec = dvaParseVttTimestampSec(startRaw),
          let endSec = dvaParseVttTimestampSec(endRaw),
          endSec > startSec else { continue }
    let textLines = blk[(tIdx + 1)...].map {
      $0.replacingOccurrences(of: "<[^>]+>", with: "", options: .regularExpression).trimmingCharacters(in: .whitespaces)
    }.filter { !$0.isEmpty }
    guard !textLines.isEmpty else { continue }
    let joined = textLines.joined(separator: "\\n")
    let isTopCue = isTopLine || dvaIsWatermarkCueText(joined) || joined.contains("♪") || joined.contains("=")
    cues.append(DvaServerPipCue(s: startSec, e: endSec, t: joined, top: isTopCue ? 1 : nil))
  }
  return dvaRedistributeWatermarkCues(cues.sorted { $0.s < $1.s }, durationSec: targetDurationSec)
}

private func dvaFormatVttTime(_ sec: Double) -> String {
  let clamped = max(0.0, sec.isFinite ? sec : 0.0)
  let totalMs = Int((clamped * 1000.0).rounded())
  let ms = totalMs % 1000
  let totalSec = totalMs / 1000
  let s = totalSec % 60
  let totalMin = totalSec / 60
  let m = totalMin % 60
  let h = totalMin / 60
  return String(format: "%02d:%02d:%02d.%03d", h, m, s, ms)
}

private func dvaBuildVttSegmentBody(
  cues: [DvaServerPipCue],
  segStart: Double,
  segEnd: Double,
  mpegtsPts: UInt64,
  isFmp4: Bool
) -> String {
  let mapPts: UInt64 = isFmp4 ? 0 : mpegtsPts
  var out = "WEBVTT\\nX-TIMESTAMP-MAP=LOCAL:00:00:00.000,MPEGTS:\\(mapPts)\\n\\n"
  var entries: [String] = []
  for c in cues {
    if c.e > segStart && c.s < segEnd {
      if c.isTop {
        entries.append("\\(dvaFormatVttTime(c.s)) --> \\(dvaFormatVttTime(c.e)) line:4%\\n\\(c.t)")
      } else {
        entries.append("\\(dvaFormatVttTime(c.s)) --> \\(dvaFormatVttTime(c.e))\\n\\(c.t)")
      }
    }
  }
  if !entries.isEmpty {
    out += entries.joined(separator: "\\n\\n") + "\\n\\n"
  }
  return out
}

private func dvaBuildCleanVttMediaPlaylist(prefix: String, durationSec: Double) -> String {
  let dur = min(21600.0, max(60.0, durationSec.isFinite && durationSec > 0 ? durationSec : 10800.0))
  let segLen = 60.0
  let count = max(1, Int(ceil(dur / segLen)))
  var lines = [
    "#EXTM3U",
    "#EXT-X-TARGETDURATION:60",
    "#EXT-X-VERSION:3",
    "#EXT-X-MEDIA-SEQUENCE:0",
    "#EXT-X-PLAYLIST-TYPE:VOD"
  ]
  for i in 0..<count {
    let ss = Double(i) * segLen
    let se = min(dur, ss + segLen)
    let sliceLen = max(0.5, se - ss)
    lines.append(String(format: "#EXTINF:%.3f,", sliceLen))
    lines.append("\\(prefix)_\\(Int(ss))_\\(Int(ceil(se))).webvtt")
  }
  lines.append("#EXT-X-ENDLIST")
  lines.append("")
  return lines.joined(separator: "\\n")
}

private func dvaBuildVttMediaPlaylist(vttUri: String, durationSec: Double) -> String {
  let dur = min(21600.0, max(60.0, durationSec.isFinite && durationSec > 0 ? durationSec : 10800.0))
  let segLen = 60.0
  let count = max(1, Int(ceil(dur / segLen)))
  let sep = vttUri.contains("?") ? "&" : "?"
  var lines = [
    "#EXTM3U",
    "#EXT-X-TARGETDURATION:60",
    "#EXT-X-VERSION:3",
    "#EXT-X-MEDIA-SEQUENCE:0",
    "#EXT-X-PLAYLIST-TYPE:VOD"
  ]
  for i in 0..<count {
    let ss = Double(i) * segLen
    let se = min(dur, ss + segLen)
    let sliceLen = max(0.5, se - ss)
    lines.append(String(format: "#EXTINF:%.3f,", sliceLen))
    lines.append("\\(vttUri)\\(sep)ss=\\(Int(ss))&se=\\(Int(ceil(se)))")
  }
  lines.append("#EXT-X-ENDLIST")
  lines.append("")
  return lines.joined(separator: "\\n")
}

private func dvaInspectMediaPlaylistDurationAndFirstSeg(_ m3u8Text: String) -> (duration: Double, firstSeg: String?) {
  var total = 0.0
  var firstSeg: String? = nil
  let lines = m3u8Text.replacingOccurrences(of: "\\r\\n", with: "\\n").replacingOccurrences(of: "\\r", with: "\\n").components(separatedBy: "\\n")
  for line in lines {
    let t = line.trimmingCharacters(in: .whitespaces)
    if t.isEmpty { continue }
    if t.hasPrefix("#EXTINF:") {
      let rest = t.dropFirst("#EXTINF:".count)
      let numPart = rest.split(separator: ",", maxSplits: 1, omittingEmptySubsequences: false).first.map(String.init) ?? ""
      if let d = Double(numPart.trimmingCharacters(in: .whitespaces)), d > 0 {
        total += d
      }
      continue
    }
    if t.hasPrefix("#") { continue }
    if firstSeg == nil {
      firstSeg = t
    }
  }
  return (total > 0 ? total : 14400.0, firstSeg)
}

private func dvaSubtitleLabelAndLang(forFileName fileName: String) -> (label: String, lang: String) {
  let lower = fileName.lowercased()
  if lower == "sub_vi.vtt" || lower == "sub_vn.vtt" {
    return ("Tiếng Việt", "vi")
  }
  if lower == "sub_en.vtt" {
    return ("English", "en")
  }
  var lang = lower
  if lang.hasPrefix("sub_") {
    lang = String(lang.dropFirst("sub_".count))
  }
  if lang.hasSuffix(".vtt") {
    lang = String(lang.dropLast(".vtt".count))
  }
  let cleanLang = lang.isEmpty ? "und" : lang
  return (cleanLang.uppercased(), cleanLang)
}

private func dvaServeOfflinePipMaster(clientFd: Int32, itemDirURL: URL, method: String) -> Bool {
  let indexURL = itemDirURL.appendingPathComponent("index.m3u8")
  guard let indexText = try? String(contentsOf: indexURL, encoding: .utf8),
        indexText.contains("#EXTM3U") else {
    return false
  }
  guard let dirItems = try? FileManager.default.contentsOfDirectory(atPath: itemDirURL.path) else {
    return false
  }
  let vttFiles = dirItems.filter { name in
    let low = name.lowercased()
    return low.hasPrefix("sub_") && low.hasSuffix(".vtt")
  }.sorted { a, b in
    let rank = { (s: String) -> Int in
      let low = s.lowercased()
      if low == "sub_vi.vtt" || low == "sub_vn.vtt" { return 0 }
      if low == "sub_en.vtt" { return 1 }
      return 2
    }
    let ra = rank(a)
    let rb = rank(b)
    return ra == rb ? (a < b) : (ra < rb)
  }

  if vttFiles.isEmpty && dvaGetServerPipCuesSnapshot().isEmpty {
    dvaSendHttpText(
      clientFd: clientFd,
      statusLine: "200 OK",
      body: indexText,
      contentType: "application/vnd.apple.mpegurl",
      headOnly: method == "HEAD"
    )
    return true
  }

  let inspected = dvaInspectMediaPlaylistDurationAndFirstSeg(indexText)
  let isFmp4 = indexText.contains("#EXT-X-MAP") ? "1" : "0"
  var pts: UInt64 = 0
  if !indexText.contains("#EXT-X-MAP"), let segRel = inspected.firstSeg, !segRel.contains("..") {
    let segURL = itemDirURL.appendingPathComponent(segRel).standardizedFileURL
    if let fh = FileHandle(forReadingAtPath: segURL.path) {
      let headData = (try? fh.read(upToCount: 65536)) ?? Data()
      try? fh.close()
      if let foundPts = dvaExtractFirstTsPts(headData) {
        pts = foundPts
      }
    }
  }

  let durInt = Int(ceil(inspected.duration))
  var outLines = ["#EXTM3U"]
  var emittedLangs = Set<String>()
  for vttName in vttFiles {
    let meta = dvaSubtitleLabelAndLang(forFileName: vttName)
    let cleanLang = meta.lang.replacingOccurrences(of: "_", with: "")
    if cleanLang.isEmpty || emittedLangs.contains(cleanLang) { continue }
    emittedLangs.insert(cleanLang)
    let subPlaylistUri = "pip_sub_\\(cleanLang)_\\(durInt)_\\(pts)_\\(isFmp4).m3u8"
    let isDefault = cleanLang == "vi" ? "YES" : "NO"
    outLines.append("#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID=\\"dvasubs\\",NAME=\\"\\(meta.label)\\",DEFAULT=\\(isDefault),AUTOSELECT=YES,FORCED=NO,LANGUAGE=\\"\\(cleanLang)\\",URI=\\"\\(subPlaylistUri)\\"")
  }
  if emittedLangs.isEmpty {
    let subPlaylistUri = "pip_sub_vi_\\(durInt)_\\(pts)_\\(isFmp4).m3u8"
    outLines.append("#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID=\\"dvasubs\\",NAME=\\"Tiếng Việt\\",DEFAULT=YES,AUTOSELECT=YES,FORCED=NO,LANGUAGE=\\"vi\\",URI=\\"\\(subPlaylistUri)\\"")
  }
  outLines.append("#EXT-X-STREAM-INF:BANDWIDTH=5000000,SUBTITLES=\\"dvasubs\\"")
  outLines.append("pip_video.m3u8")
  outLines.append("")
  dvaSendHttpText(
    clientFd: clientFd,
    statusLine: "200 OK",
    body: outLines.joined(separator: "\\n"),
    contentType: "application/vnd.apple.mpegurl",
    headOnly: method == "HEAD"
  )
  return true
}

private func dvaNormalizeVodMediaPlaylist(_ rawM3u8: String, baseURL: URL?) -> String {
  let norm = rawM3u8.replacingOccurrences(of: "\\r\\n", with: "\\n").replacingOccurrences(of: "\\r", with: "\\n")
  let lines = norm.components(separatedBy: "\\n")
  let hasEndList = lines.contains { $0.trimmingCharacters(in: .whitespaces).uppercased().hasPrefix("#EXT-X-ENDLIST") }
  var out: [String] = []
  for line in lines {
    let trimmed = line.trimmingCharacters(in: .whitespaces)
    if trimmed.isEmpty {
      out.append("")
      continue
    }
    if hasEndList && trimmed.uppercased().hasPrefix("#EXT-X-PLAYLIST-TYPE:EVENT") {
      out.append("#EXT-X-PLAYLIST-TYPE:VOD")
      continue
    }
    if trimmed.hasPrefix("#") {
      if let baseURL, (trimmed.hasPrefix("#EXT-X-MAP") || trimmed.hasPrefix("#EXT-X-KEY")) {
        out.append(dvaRewriteHlsAttributeUri(trimmed, baseURL: baseURL))
      } else {
        out.append(trimmed)
      }
      continue
    }
    if let baseURL {
      out.append(dvaResolveRelativeUrl(trimmed, base: baseURL))
    } else {
      out.append(trimmed)
    }
  }
  return out.joined(separator: "\\n")
}

private func dvaRewriteHlsAttributeUri(_ line: String, baseURL: URL) -> String {
  guard let uriRange = line.range(of: "URI=\\"") else {
    return line
  }
  let afterQuote = line[uriRange.upperBound...]
  guard let endQuote = afterQuote.firstIndex(of: "\\"") else {
    return line
  }
  let rawUri = String(line[uriRange.upperBound..<endQuote])
  let absUri = dvaResolveRelativeUrl(rawUri, base: baseURL)
  return String(line[..<uriRange.upperBound]) + absUri + String(line[endQuote...])
}

private let dvaPipVttCacheLock = NSLock()
nonisolated(unsafe) private var dvaPipVttCache: [String: (ts: TimeInterval, pts: UInt64, isFmp4: Bool, cues: [DvaServerPipCue], body: String)] = [:]

private let dvaPipProbeCacheLock = NSLock()
nonisolated(unsafe) private var dvaPipProbeCache: [String: (ts: TimeInterval, pts: UInt64, isFmp4: Bool)] = [:]

private let dvaHlsPipSessionsLock = NSLock()
nonisolated(unsafe) private var dvaHlsPipSessions: [String: (masterUrl: String, videoUrl: String, vnUrl: String, enUrl: String, probeUrl: String, dur: Int, isFmp4: Bool, masterBody: String, vodBody: String, ts: TimeInterval)] = [:]

private func dvaStableSessionId(_ input: String) -> String {
  var h: UInt64 = 14695981039346656037
  for b in input.utf8 {
    h ^= UInt64(b)
    h = h &* 1099511628211
  }
  return String(format: "%016llx", h)
}

private func dvaSaveHlsPipSession(_ sid: String, masterUrl: String, videoUrl: String, vnUrl: String, enUrl: String, probeUrl: String, dur: Int, isFmp4: Bool, masterBody: String = "", vodBody: String = "") {
  dvaHlsPipSessionsLock.lock()
  let prevVod = vodBody.isEmpty ? (dvaHlsPipSessions[sid]?.vodBody ?? "") : vodBody
  let prevMaster = masterBody.isEmpty ? (dvaHlsPipSessions[sid]?.masterBody ?? "") : masterBody
  if dvaHlsPipSessions.count >= 32, dvaHlsPipSessions[sid] == nil, let oldestKey = dvaHlsPipSessions.min(by: { $0.value.ts < $1.value.ts })?.key {
    dvaHlsPipSessions.removeValue(forKey: oldestKey)
  }
  dvaHlsPipSessions[sid] = (masterUrl: masterUrl, videoUrl: videoUrl, vnUrl: vnUrl, enUrl: enUrl, probeUrl: probeUrl, dur: dur, isFmp4: isFmp4, masterBody: prevMaster, vodBody: prevVod, ts: Date().timeIntervalSince1970)
  dvaHlsPipSessionsLock.unlock()
}

private func dvaUpdateHlsPipSessionBodies(_ sid: String, masterBody: String? = nil, vodBody: String? = nil) {
  dvaHlsPipSessionsLock.lock()
  if var cur = dvaHlsPipSessions[sid] {
    if let mb = masterBody, !mb.isEmpty {
      cur.masterBody = mb
    }
    if let vb = vodBody, !vb.isEmpty {
      cur.vodBody = vb
    }
    cur.ts = Date().timeIntervalSince1970
    dvaHlsPipSessions[sid] = cur
  }
  dvaHlsPipSessionsLock.unlock()
}

private func dvaGetHlsPipSession(_ sid: String) -> (masterUrl: String, videoUrl: String, vnUrl: String, enUrl: String, probeUrl: String, dur: Int, isFmp4: Bool, masterBody: String, vodBody: String, ts: TimeInterval)? {
  dvaHlsPipSessionsLock.lock()
  let sess = dvaHlsPipSessions[sid]
  dvaHlsPipSessionsLock.unlock()
  return sess
}

private func dvaDirectorySizeAndRemove(_ dirURL: URL) -> Int {
  let fm = FileManager.default
  var freed = 0
  if let enumerator = fm.enumerator(at: dirURL, includingPropertiesForKeys: [.fileSizeKey], options: [], errorHandler: nil) {
    for case let fileURL as URL in enumerator {
      if let sz = (try? fileURL.resourceValues(forKeys: [.fileSizeKey]))?.fileSize, sz > 0 {
        freed += sz
      }
    }
  }
  try? fm.removeItem(at: dirURL)
  return freed
}

private func dvaPurgePipSubtitleCaches() -> Int {
  dvaServerPipCuesLock.lock()
  dvaServerPipCues.removeAll()
  dvaServerPipCuesByUrl.removeAll()
  dvaServerPipCuesLock.unlock()

  dvaPipVttCacheLock.lock()
  dvaPipVttCache.removeAll()
  dvaPipVttCacheLock.unlock()

  dvaPipProbeCacheLock.lock()
  dvaPipProbeCache.removeAll()
  dvaPipProbeCacheLock.unlock()

  dvaHlsPipSessionsLock.lock()
  dvaHlsPipSessions.removeAll()
  dvaHlsPipSessionsLock.unlock()

  let tmp = FileManager.default.temporaryDirectory
  var freed = 0
  freed += dvaDirectorySizeAndRemove(tmp.appendingPathComponent("dva_pip_cues", isDirectory: true))
  freed += dvaDirectorySizeAndRemove(tmp.appendingPathComponent("dva_pip_tx3g", isDirectory: true))
  return freed
}

private func dvaPurgeAllNativeCaches(completion: @escaping @Sendable (Int) -> Void) {
  var freed = dvaPurgePipSubtitleCaches()
  let tmp = FileManager.default.temporaryDirectory
  freed += dvaDirectorySizeAndRemove(tmp.appendingPathComponent("dva_notif_img", isDirectory: true))
  let urlCacheBytes = URLCache.shared.currentDiskUsage + URLCache.shared.currentMemoryUsage
  if urlCacheBytes > 0 {
    freed += urlCacheBytes
  }
  URLCache.shared.removeAllCachedResponses()
  let baseFreed = freed
#if os(iOS) && canImport(WebKit)
  DispatchQueue.main.async {
    MainActor.assumeIsolated {
      let types: Set<String> = [
        WKWebsiteDataTypeDiskCache,
        WKWebsiteDataTypeMemoryCache,
        WKWebsiteDataTypeOfflineWebApplicationCache,
        WKWebsiteDataTypeFetchCache
      ]
      WKWebsiteDataStore.default().removeData(ofTypes: types, modifiedSince: .distantPast) {
        completion(baseFreed)
      }
    }
  }
#else
  completion(baseFreed)
#endif
}

private func dvaResolveOnlineVttPackage(vttStr: String, probeUrl: String) -> (pts: UInt64, isFmp4: Bool, cues: [DvaServerPipCue], body: String) {
  let cacheKey = "\\(vttStr)|\\(probeUrl)"
  let now = Date().timeIntervalSince1970

  dvaPipVttCacheLock.lock()
  if let cached = dvaPipVttCache[cacheKey], (now - cached.ts) < 1800.0 {
    dvaPipVttCacheLock.unlock()
    return (cached.pts, cached.isFmp4, cached.cues, cached.body)
  }
  dvaPipVttCacheLock.unlock()

  var pts: UInt64 = 0
  var detectedFmp4 = false
  var probedOk = false
  if !probeUrl.isEmpty {
    dvaPipProbeCacheLock.lock()
    let cachedProbe = dvaPipProbeCache[probeUrl]
    dvaPipProbeCacheLock.unlock()
    if let cp = cachedProbe, (now - cp.ts) < 1800.0 {
      pts = cp.pts
      detectedFmp4 = cp.isFmp4
      probedOk = true
    } else {
      var segToProbe = probeUrl
      if segToProbe.lowercased().contains(".m3u8") {
        let subPl = dvaFetchRemoteSync(urlStr: segToProbe, timeoutSec: 5.5)
        if let pData = subPl.data, let pTxt = String(data: pData, encoding: .utf8), pTxt.contains("#EXTM3U") {
          if pTxt.contains("#EXT-X-MAP") {
            detectedFmp4 = true
            probedOk = true
          }
          let subBase = subPl.finalUrl.flatMap { dvaMakeSafeURL($0) } ?? dvaMakeSafeURL(segToProbe)
          let insp = dvaInspectMediaPlaylistDurationAndFirstSeg(pTxt)
          if let s = insp.firstSeg, let b = subBase {
            segToProbe = dvaResolveRelativeUrl(s, base: b)
          }
        }
      }
      if !detectedFmp4 && (segToProbe.lowercased().contains(".ts") || segToProbe.lowercased().contains(".seg") || !segToProbe.lowercased().contains(".m3u8")) {
        let segRes = dvaFetchRemoteSync(urlStr: segToProbe, rangeBytes: "bytes=0-65535", timeoutSec: 5.5)
        if let segData = segRes.data, let foundPts = dvaExtractFirstTsPts(segData) {
          pts = foundPts
          probedOk = true
        }
      }
      if probedOk {
        dvaPipProbeCacheLock.lock()
        if dvaPipProbeCache.count >= 32, let oldestKey = dvaPipProbeCache.min(by: { $0.value.ts < $1.value.ts })?.key {
          dvaPipProbeCache.removeValue(forKey: oldestKey)
        }
        dvaPipProbeCache[probeUrl] = (ts: now, pts: pts, isFmp4: detectedFmp4)
        dvaPipProbeCacheLock.unlock()
      }
    }
  }

  var vttText = ""
  var fetchedOk = false
  if !vttStr.isEmpty {
    let vRes = dvaFetchRemoteSync(urlStr: vttStr, timeoutSec: 6.0)
    if vRes.status >= 200 && vRes.status < 400, let vData = vRes.data, let txt = String(data: vData, encoding: .utf8) {
      if txt.contains("-->") || txt.uppercased().contains("WEBVTT") {
        vttText = txt
        fetchedOk = true
      }
    }
  }
  let parsedCues = fetchedOk ? dvaParseVttTextToCues(vttText) : []
  let normalizedVtt = dvaNormalizeHlsVtt(vttText, mpegtsPts: pts)
  if fetchedOk && (probeUrl.isEmpty || probedOk) || (vttStr.isEmpty && probedOk) {
    dvaPipVttCacheLock.lock()
    if dvaPipVttCache.count >= 20, let oldestKey = dvaPipVttCache.min(by: { $0.value.ts < $1.value.ts })?.key {
      dvaPipVttCache.removeValue(forKey: oldestKey)
    }
    dvaPipVttCache[cacheKey] = (ts: Date().timeIntervalSince1970, pts: pts, isFmp4: detectedFmp4, cues: parsedCues, body: normalizedVtt)
    dvaPipVttCacheLock.unlock()
  }
  return (pts, detectedFmp4, parsedCues, normalizedVtt)
}

private func dvaResolveAndNormalizeOnlineVtt(vttStr: String, probeUrl: String) -> String {
  return dvaResolveOnlineVttPackage(vttStr: vttStr, probeUrl: probeUrl).body
}

private func dvaWarmOnlineVttCacheAsync(vnUrl: String, enUrl: String, probeUrl: String) {
  guard !vnUrl.isEmpty || !enUrl.isEmpty || !probeUrl.isEmpty else { return }
  DispatchQueue.global(qos: .utility).async {
    if !probeUrl.isEmpty {
      _ = dvaResolveOnlineVttPackage(vttStr: "", probeUrl: probeUrl)
    }
    if !vnUrl.isEmpty {
      _ = dvaResolveAndNormalizeOnlineVtt(vttStr: vnUrl, probeUrl: probeUrl)
    }
    if !enUrl.isEmpty {
      _ = dvaResolveAndNormalizeOnlineVtt(vttStr: enUrl, probeUrl: probeUrl)
    }
  }
}

private func dvaHandleOnlineHlsPip(clientFd: Int32, subPath: String, rawTarget: String, method: String, localPort: UInt16) {
  if subPath == "/hls-pip/ping" {
    dvaSendHttpText(
      clientFd: clientFd,
      statusLine: "200 OK",
      body: "{\\"ok\\":true,\\"pipProxy\\":true}",
      contentType: "application/json; charset=utf-8",
      headOnly: method == "HEAD"
    )
    return
  }

  if subPath.hasPrefix("/hls-pip/s/") {
    let remainder = String(subPath.dropFirst("/hls-pip/s/".count))
    let segParts = remainder.split(separator: "/", maxSplits: 1, omittingEmptySubsequences: false)
    guard segParts.count == 2 else {
      dvaSendHttpText(clientFd: clientFd, statusLine: "404 Not Found", body: "Not Found")
      return
    }
    let sid = String(segParts[0])
    let tail = String(segParts[1])
    guard let sess = dvaGetHlsPipSession(sid) else {
      dvaSendHttpText(clientFd: clientFd, statusLine: "404 Not Found", body: "Session Expired")
      return
    }
    if tail == "video.m3u8" {
      if !sess.vodBody.isEmpty && (Date().timeIntervalSince1970 - sess.ts) < 1800.0 {
        dvaSendHttpText(
          clientFd: clientFd,
          statusLine: "200 OK",
          body: sess.vodBody,
          contentType: "application/vnd.apple.mpegurl",
          headOnly: method == "HEAD"
        )
        return
      }
      guard !sess.videoUrl.isEmpty, let srcURL = dvaMakeSafeURL(sess.videoUrl) else {
        dvaSendHttpText(clientFd: clientFd, statusLine: "404 Not Found", body: "Missing src")
        return
      }
      let fetched = dvaFetchRemoteSync(urlStr: sess.videoUrl, timeoutSec: 6.0)
      guard let data = fetched.data,
            let m3u8Text = String(data: data, encoding: .utf8),
            m3u8Text.contains("#EXTM3U") else {
        dvaSendHttpText(
          clientFd: clientFd,
          statusLine: "302 Found",
          body: "",
          extraHeaders: ["Location: \\(sess.videoUrl)"],
          headOnly: method == "HEAD"
        )
        return
      }
      let baseURL = fetched.finalUrl.flatMap { dvaMakeSafeURL($0) } ?? srcURL
      let vodBody = dvaNormalizeVodMediaPlaylist(m3u8Text, baseURL: baseURL)
      if vodBody.uppercased().contains("#EXT-X-ENDLIST") {
        dvaUpdateHlsPipSessionBodies(sid, vodBody: vodBody)
      }
      dvaSendHttpText(
        clientFd: clientFd,
        statusLine: "200 OK",
        body: vodBody,
        contentType: "application/vnd.apple.mpegurl",
        headOnly: method == "HEAD"
      )
      return
    }
    if tail == "sub_vi.m3u8" || tail == "sub_en.m3u8" {
      let lang = (tail == "sub_en.m3u8") ? "en" : "vi"
      let body = dvaBuildCleanVttMediaPlaylist(
        prefix: "/hls-pip/s/\\(sid)/seg_\\(lang)",
        durationSec: Double(sess.dur)
      )
      dvaSendHttpText(
        clientFd: clientFd,
        statusLine: "200 OK",
        body: body,
        contentType: "application/vnd.apple.mpegurl",
        headOnly: method == "HEAD"
      )
      return
    }
    if tail.hasPrefix("seg_") && tail.hasSuffix(".webvtt") {
      let inner = String(tail.dropFirst("seg_".count).dropLast(".webvtt".count))
      let parts = inner.split(separator: "_", omittingEmptySubsequences: false)
      guard parts.count == 3,
            let ss = Double(parts[1]),
            let se = Double(parts[2]) else {
        dvaSendHttpText(clientFd: clientFd, statusLine: "400 Bad Request", body: "Invalid segment")
        return
      }
      let lang = String(parts[0]).lowercased()
      let liveCues = dvaGetServerPipCuesSnapshot(forUrl: sess.masterUrl)
      let useLiveOnly = !liveCues.isEmpty
      let targetVtt = (lang == "en") ? sess.enUrl : sess.vnUrl
      let pkg = dvaResolveOnlineVttPackage(vttStr: useLiveOnly ? "" : targetVtt, probeUrl: sess.probeUrl)
      let activeCues: [DvaServerPipCue] = useLiveOnly ? liveCues : (!pkg.cues.isEmpty ? pkg.cues : liveCues)
      let segBody = dvaBuildVttSegmentBody(
        cues: activeCues,
        segStart: ss,
        segEnd: se,
        mpegtsPts: pkg.pts,
        isFmp4: sess.isFmp4 || pkg.isFmp4
      )
      dvaSendHttpText(
        clientFd: clientFd,
        statusLine: "200 OK",
        body: segBody,
        contentType: "text/vtt",
        headOnly: method == "HEAD"
      )
      return
    }
    dvaSendHttpText(clientFd: clientFd, statusLine: "404 Not Found", body: "Not Found")
    return
  }

  let query = dvaParseQueryParams(rawTarget)

  if subPath == "/hls-pip/master.m3u8" {
    guard let srcStr = query["src"], let srcURL = dvaMakeSafeURL(srcStr) else {
      dvaSendHttpText(clientFd: clientFd, statusLine: "400 Bad Request", body: "Missing src")
      return
    }
    let vnUrl = query["vn"] ?? ""
    let enUrl = query["en"] ?? ""
    let sid = dvaStableSessionId("\\(srcStr)|\\(vnUrl)|\\(enUrl)")
    let fullMasterUrl = "http://127.0.0.1:\\(localPort)\\(rawTarget)"

    if let cachedSess = dvaGetHlsPipSession(sid),
       !cachedSess.masterBody.isEmpty,
       (Date().timeIntervalSince1970 - cachedSess.ts) < 1800.0 {
      dvaSendHttpText(
        clientFd: clientFd,
        statusLine: "200 OK",
        body: cachedSess.masterBody,
        contentType: "application/vnd.apple.mpegurl",
        headOnly: method == "HEAD"
      )
      return
    }

    let fetched = dvaFetchRemoteSync(urlStr: srcStr, timeoutSec: 6.0)
    guard let data = fetched.data,
          let m3u8Text = String(data: data, encoding: .utf8),
          m3u8Text.contains("#EXTM3U") else {
      dvaSendHttpText(
        clientFd: clientFd,
        statusLine: "302 Found",
        body: "",
        extraHeaders: ["Location: \\(srcStr)"]
      )
      return
    }

    let baseURL = fetched.finalUrl.flatMap { dvaMakeSafeURL($0) } ?? srcURL
    let normText = m3u8Text.replacingOccurrences(of: "\\r\\n", with: "\\n").replacingOccurrences(of: "\\r", with: "\\n")

    if normText.contains("#EXT-X-STREAM-INF") {
      // Master playlist: absolutize URIs and inject clean WebVTT subtitle tracks
      let lines = normText.components(separatedBy: "\\n")
      var outLines: [String] = []
      var injectedSubs = false
      var expectStreamUri = false
      var firstVariantUri: String? = nil

      let makeSubHeaderLines = { () -> [String] in
        var arr: [String] = []
        let hasVi = !vnUrl.isEmpty || !dvaGetServerPipCuesSnapshot(forUrl: fullMasterUrl).isEmpty
        if hasVi {
          arr.append("#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID=\\"dvasubs\\",NAME=\\"Tiếng Việt\\",DEFAULT=YES,AUTOSELECT=YES,FORCED=NO,LANGUAGE=\\"vi\\",URI=\\"/hls-pip/s/\\(sid)/sub_vi.m3u8\\"")
        }
        if !enUrl.isEmpty {
          arr.append("#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID=\\"dvasubs\\",NAME=\\"English\\",DEFAULT=\\(hasVi ? "NO" : "YES"),AUTOSELECT=YES,FORCED=NO,LANGUAGE=\\"en\\",URI=\\"/hls-pip/s/\\(sid)/sub_en.m3u8\\"")
        }
        return arr
      }

      // First pass to find first variant URL so probe knows where to fetch initial segment PTS if needed
      for (idx, line) in lines.enumerated() {
        if line.trimmingCharacters(in: .whitespaces).hasPrefix("#EXT-X-STREAM-INF") {
          for j in (idx + 1)..<lines.count {
            let nxt = lines[j].trimmingCharacters(in: .whitespaces)
            if !nxt.isEmpty && !nxt.hasPrefix("#") {
              firstVariantUri = dvaResolveRelativeUrl(nxt, base: baseURL)
              break
            }
          }
          if firstVariantUri != nil { break }
        }
      }

      for line in lines {
        let trimmed = line.trimmingCharacters(in: .whitespaces)
        if trimmed.isEmpty {
          outLines.append("")
          continue
        }
        if expectStreamUri && !trimmed.hasPrefix("#") {
          outLines.append(dvaResolveRelativeUrl(trimmed, base: baseURL))
          expectStreamUri = false
          continue
        }
        if trimmed.hasPrefix("#EXT-X-STREAM-INF") {
          if !injectedSubs {
            outLines.append(contentsOf: makeSubHeaderLines())
            injectedSubs = true
          }
          var modLine = trimmed
          if let range = modLine.range(of: "SUBTITLES=\\"[^\\"]*\\"", options: .regularExpression) {
            modLine.replaceSubrange(range, with: "SUBTITLES=\\"dvasubs\\"")
          } else {
            modLine += ",SUBTITLES=\\"dvasubs\\""
          }
          outLines.append(modLine)
          expectStreamUri = true
          continue
        }
        if trimmed.hasPrefix("#EXT-X-MEDIA") || trimmed.hasPrefix("#EXT-X-I-FRAME-STREAM-INF") {
          outLines.append(dvaRewriteHlsAttributeUri(trimmed, baseURL: baseURL))
          continue
        }
        outLines.append(trimmed)
      }

      if !injectedSubs {
        outLines.append(contentsOf: makeSubHeaderLines())
      }

      let masterOut = outLines.joined(separator: "\\n")
      dvaSaveHlsPipSession(sid, masterUrl: fullMasterUrl, videoUrl: "", vnUrl: vnUrl, enUrl: enUrl, probeUrl: firstVariantUri ?? "", dur: 10800, isFmp4: false, masterBody: masterOut)

      if method != "HEAD" {
        dvaWarmOnlineVttCacheAsync(vnUrl: vnUrl, enUrl: enUrl, probeUrl: firstVariantUri ?? "")
      }

      dvaSendHttpText(
        clientFd: clientFd,
        statusLine: "200 OK",
        body: masterOut,
        contentType: "application/vnd.apple.mpegurl",
        headOnly: method == "HEAD"
      )
      return
    }

    // Media playlist: synthesize Master Playlist pointing SUBTITLES and video to query-free session routes
    let inspected = dvaInspectMediaPlaylistDurationAndFirstSeg(normText)
    let hasEndList = normText.uppercased().contains("#EXT-X-ENDLIST")
    let durInt = hasEndList ? Int(ceil(inspected.duration)) : max(Int(ceil(inspected.duration)), 10800)
    let isFmp4 = normText.contains("#EXT-X-MAP")
    let probeSegAbs = inspected.firstSeg.map { dvaResolveRelativeUrl($0, base: baseURL) } ?? ""
    let mediaPlaylistTarget = (baseURL.scheme?.lowercased().hasPrefix("http") == true) ? baseURL.absoluteString : srcStr
    let cachedVod = hasEndList ? dvaNormalizeVodMediaPlaylist(normText, baseURL: baseURL) : ""

    var outLines = ["#EXTM3U"]
    var hasSub = false
    let hasVi = !vnUrl.isEmpty || !dvaGetServerPipCuesSnapshot(forUrl: fullMasterUrl).isEmpty
    if hasVi {
      outLines.append("#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID=\\"dvasubs\\",NAME=\\"Tiếng Việt\\",DEFAULT=YES,AUTOSELECT=YES,FORCED=NO,LANGUAGE=\\"vi\\",URI=\\"/hls-pip/s/\\(sid)/sub_vi.m3u8\\"")
      hasSub = true
    }
    if !enUrl.isEmpty {
      outLines.append("#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID=\\"dvasubs\\",NAME=\\"English\\",DEFAULT=\\(hasVi ? "NO" : "YES"),AUTOSELECT=YES,FORCED=NO,LANGUAGE=\\"en\\",URI=\\"/hls-pip/s/\\(sid)/sub_en.m3u8\\"")
      hasSub = true
    }
    if !hasSub {
      dvaSaveHlsPipSession(sid, masterUrl: fullMasterUrl, videoUrl: mediaPlaylistTarget, vnUrl: vnUrl, enUrl: enUrl, probeUrl: probeSegAbs, dur: durInt, isFmp4: isFmp4, vodBody: cachedVod)
      dvaSendHttpText(
        clientFd: clientFd,
        statusLine: "302 Found",
        body: "",
        extraHeaders: ["Location: \\(mediaPlaylistTarget)"],
        headOnly: method == "HEAD"
      )
      return
    }
    outLines.append("#EXT-X-STREAM-INF:BANDWIDTH=5000000,SUBTITLES=\\"dvasubs\\"")
    outLines.append("/hls-pip/s/\\(sid)/video.m3u8")
    outLines.append("")

    let masterOut = outLines.joined(separator: "\\n")
    dvaSaveHlsPipSession(
      sid,
      masterUrl: fullMasterUrl,
      videoUrl: mediaPlaylistTarget,
      vnUrl: vnUrl,
      enUrl: enUrl,
      probeUrl: probeSegAbs,
      dur: durInt,
      isFmp4: isFmp4,
      masterBody: hasEndList ? masterOut : "",
      vodBody: cachedVod
    )

    if method != "HEAD" {
      dvaWarmOnlineVttCacheAsync(vnUrl: vnUrl, enUrl: enUrl, probeUrl: probeSegAbs)
    }

    dvaSendHttpText(
      clientFd: clientFd,
      statusLine: "200 OK",
      body: masterOut,
      contentType: "application/vnd.apple.mpegurl",
      headOnly: method == "HEAD"
    )
    return
  }

  if subPath == "/hls-pip/video.m3u8" {
    guard let srcStr = query["src"], let srcURL = dvaMakeSafeURL(srcStr) else {
      dvaSendHttpText(clientFd: clientFd, statusLine: "400 Bad Request", body: "Missing src")
      return
    }
    let fetched = dvaFetchRemoteSync(urlStr: srcStr, timeoutSec: 6.0)
    guard let data = fetched.data,
          let m3u8Text = String(data: data, encoding: .utf8),
          m3u8Text.contains("#EXTM3U") else {
      dvaSendHttpText(
        clientFd: clientFd,
        statusLine: "302 Found",
        body: "",
        extraHeaders: ["Location: \\(srcStr)"],
        headOnly: method == "HEAD"
      )
      return
    }
    let baseURL = fetched.finalUrl.flatMap { dvaMakeSafeURL($0) } ?? srcURL
    let vodBody = dvaNormalizeVodMediaPlaylist(m3u8Text, baseURL: baseURL)
    dvaSendHttpText(
      clientFd: clientFd,
      statusLine: "200 OK",
      body: vodBody,
      contentType: "application/vnd.apple.mpegurl",
      headOnly: method == "HEAD"
    )
    return
  }

  if subPath == "/hls-pip/sub.m3u8" {
    let vttStr = query["vtt"] ?? ""
    let lang = query["lang"] ?? "vi"
    let dur = Double(query["dur"] ?? "") ?? 10800.0
    let probe = query["probe"] ?? ""
    let fmp4 = query["fmp4"] ?? "0"
    var segUri = "/hls-pip/sub_seg.vtt?vtt=" + dvaPercentEncodeQueryVal(vttStr) + "&lang=" + dvaPercentEncodeQueryVal(lang) + "&fmp4=" + dvaPercentEncodeQueryVal(fmp4)
    if !probe.isEmpty {
      segUri += "&probe=" + dvaPercentEncodeQueryVal(probe)
    }
    let body = dvaBuildVttMediaPlaylist(vttUri: segUri, durationSec: dur)
    dvaSendHttpText(
      clientFd: clientFd,
      statusLine: "200 OK",
      body: body,
      contentType: "application/vnd.apple.mpegurl",
      headOnly: method == "HEAD"
    )
    return
  }

  if subPath == "/hls-pip/sub_seg.vtt" {
    let vttStr = query["vtt"] ?? ""
    let probeUrl = query["probe"] ?? ""
    let lang = (query["lang"] ?? "vi").lowercased()
    let ss = Double(query["ss"] ?? "") ?? 0.0
    let se = Double(query["se"] ?? "") ?? 21600.0
    let fmp4Flag = (query["fmp4"] ?? "0") == "1"

    let liveCues = dvaGetServerPipCuesSnapshot()
    let useLiveOnly = (lang != "en" && !liveCues.isEmpty)
    let pkg = dvaResolveOnlineVttPackage(vttStr: useLiveOnly ? "" : vttStr, probeUrl: probeUrl)
    let activeCues: [DvaServerPipCue] = useLiveOnly ? liveCues : (!pkg.cues.isEmpty ? pkg.cues : liveCues)
    let segBody = dvaBuildVttSegmentBody(
      cues: activeCues,
      segStart: ss,
      segEnd: se,
      mpegtsPts: pkg.pts,
      isFmp4: fmp4Flag || pkg.isFmp4
    )
    dvaSendHttpText(
      clientFd: clientFd,
      statusLine: "200 OK",
      body: segBody,
      contentType: "text/vtt",
      headOnly: method == "HEAD"
    )
    return
  }

  if subPath == "/hls-pip/sub.vtt" {
    let vttStr = query["vtt"] ?? ""
    let probeUrl = query["probe"] ?? ""
    let normalizedVtt = dvaResolveAndNormalizeOnlineVtt(vttStr: vttStr, probeUrl: probeUrl)
    dvaSendHttpText(
      clientFd: clientFd,
      statusLine: "200 OK",
      body: normalizedVtt,
      contentType: "text/vtt",
      headOnly: method == "HEAD"
    )
    return
  }

  dvaSendHttpText(clientFd: clientFd, statusLine: "404 Not Found", body: "Not Found")
}

private func dvaPatchMp4Hev1ToHvc1Bytes(_ bytes: inout [UInt8]) {
  let count = bytes.count
  guard count >= 94 else { return }
  var i = 4
  while i + 90 <= count {
    if bytes[i] == 0x68 && bytes[i + 1] == 0x65 && bytes[i + 2] == 0x76 && bytes[i + 3] == 0x31 {
      let zerosOk =
        bytes[i + 4] == 0 && bytes[i + 5] == 0 && bytes[i + 6] == 0 &&
        bytes[i + 7] == 0 && bytes[i + 8] == 0 && bytes[i + 9] == 0
      let dataRefOk = bytes[i + 10] != 0 || bytes[i + 11] != 0
      if zerosOk && dataRefOk {
        let entrySize =
          (Int(bytes[i - 4]) << 24) |
          (Int(bytes[i - 3]) << 16) |
          (Int(bytes[i - 2]) << 8) |
          Int(bytes[i - 1])
        if entrySize >= 94 && entrySize <= 16384 {
          let entryEnd = min(count, i - 4 + entrySize)
          var childOff = i + 82
          var hasHvcC = false
          while childOff + 8 <= entryEnd {
            if bytes[childOff + 4] == 0x68 &&
               bytes[childOff + 5] == 0x76 &&
               bytes[childOff + 6] == 0x63 &&
               bytes[childOff + 7] == 0x43 {
              hasHvcC = true
              break
            }
            let boxSize =
              (Int(bytes[childOff]) << 24) |
              (Int(bytes[childOff + 1]) << 16) |
              (Int(bytes[childOff + 2]) << 8) |
              Int(bytes[childOff + 3])
            if boxSize < 8 {
              break
            }
            childOff += boxSize
          }
          if hasHvcC {
            bytes[i + 1] = 0x76
            bytes[i + 2] = 0x63
          }
        }
      }
      i += 4
    } else {
      i += 1
    }
  }
}

private let dvaMp4DisconnectQueue = DispatchQueue(
  label: "com.dangvietanh.dvaplay.mp4proxy.disconnect",
  qos: .utility
)

private final class DvaMp4ProxyStreamDelegate: NSObject, URLSessionDataDelegate, @unchecked Sendable {
  private let isHead: Bool
  private let lock = NSLock()
  private var clientFd: Int32
  private var headersSent = false
  private var aborted = false
  private var closed = false
  private var carry: [UInt8] = []
  private var activeSession: URLSession?
  private weak var activeTask: URLSessionDataTask?
  private var disconnectSource: DispatchSourceRead?

  init(clientFd: Int32, isHead: Bool) {
    self.clientFd = clientFd
    self.isHead = isHead
    super.init()
  }

  func start(session: URLSession, task: URLSessionDataTask) {
    let closeFd = self.clientFd
    let src = DispatchSource.makeReadSource(fileDescriptor: closeFd, queue: dvaMp4DisconnectQueue)
    src.setEventHandler { [weak self] in
      guard let self else { return }
      var peekByte: UInt8 = 0
      let flags = Int32(MSG_PEEK) | Int32(MSG_DONTWAIT)
      let n = Darwin.recv(closeFd, &peekByte, 1, flags)
      if n == 0 || (n < 0 && errno != EAGAIN && errno != EWOULDBLOCK && errno != EINTR) {
        self.abortFromClientDisconnect()
      }
    }
    src.setCancelHandler {
      _ = Darwin.shutdown(closeFd, SHUT_RDWR)
      _ = Darwin.close(closeFd)
    }

    lock.lock()
    self.activeSession = session
    self.activeTask = task
    self.disconnectSource = src
    lock.unlock()

    src.resume()
    task.resume()
  }

  private func abortFromClientDisconnect() {
    var taskToCancel: URLSessionDataTask? = nil
    var fdToShutdown: Int32 = -1
    lock.lock()
    if !aborted && !closed {
      aborted = true
      taskToCancel = activeTask
      fdToShutdown = clientFd
    }
    lock.unlock()
    if fdToShutdown >= 0 {
      _ = Darwin.shutdown(fdToShutdown, SHUT_RDWR)
    }
    taskToCancel?.cancel()
  }

  private func cleanupResources() {
    var srcToCancel: DispatchSourceRead? = nil
    var directFdToClose: Int32 = -1
    var sessToClose: URLSession? = nil
    lock.lock()
    if !closed {
      closed = true
      srcToCancel = disconnectSource
      disconnectSource = nil
      if srcToCancel == nil {
        directFdToClose = clientFd
      }
      clientFd = -1
      sessToClose = activeSession
      activeSession = nil
      activeTask = nil
      carry.removeAll(keepingCapacity: false)
    }
    lock.unlock()

    if let src = srcToCancel {
      src.cancel()
    } else if directFdToClose >= 0 {
      _ = Darwin.shutdown(directFdToClose, SHUT_RDWR)
      _ = Darwin.close(directFdToClose)
    }
    sessToClose?.invalidateAndCancel()
  }

  func urlSession(
    _ session: URLSession,
    dataTask: URLSessionDataTask,
    didReceive response: URLResponse,
    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
  ) {
    guard let httpResp = response as? HTTPURLResponse else {
      completionHandler(.cancel)
      return
    }
    let code = httpResp.statusCode
    let statusReason: String
    switch code {
    case 200: statusReason = "200 OK"
    case 206: statusReason = "206 Partial Content"
    case 304: statusReason = "304 Not Modified"
    case 403: statusReason = "403 Forbidden"
    case 404: statusReason = "404 Not Found"
    case 416: statusReason = "416 Range Not Satisfiable"
    default: statusReason = "\\(code) OK"
    }

    var lines: [String] = [
      "HTTP/1.1 \\(statusReason)",
      "Access-Control-Allow-Origin: *",
      "Access-Control-Allow-Methods: GET, HEAD, OPTIONS",
      "Access-Control-Allow-Headers: Range, Origin, Content-Type, Accept",
      "Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges",
      "Accept-Ranges: bytes",
      "Connection: close"
    ]
    let passKeys = ["content-type", "content-length", "content-range", "cache-control", "etag", "last-modified"]
    var sawType = false
    for (kAny, vAny) in httpResp.allHeaderFields {
      let keyStr = String(describing: kAny)
      let keyLower = keyStr.lowercased()
      if keyLower == "content-type" {
        sawType = true
      }
      if passKeys.contains(keyLower) {
        lines.append("\\(keyStr): \\(vAny)")
      }
    }
    if !sawType {
      lines.append("Content-Type: video/mp4")
    }

    lock.lock()
    let fd = clientFd
    let alreadyAborted = aborted || closed || fd < 0
    lock.unlock()
    if alreadyAborted {
      completionHandler(.cancel)
      return
    }

    let hdrBytes = Array((lines.joined(separator: "\\r\\n") + "\\r\\n\\r\\n").utf8)
    let ok = dvaWriteAll(fd, hdrBytes)
    lock.lock()
    headersSent = true
    if !ok {
      aborted = true
    }
    lock.unlock()

    if !ok || isHead || code >= 400 {
      completionHandler(.cancel)
      return
    }
    completionHandler(.allow)
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    if data.isEmpty { return }
    var toWrite: [UInt8]? = nil
    var fd: Int32 = -1
    lock.lock()
    if aborted || closed || clientFd < 0 {
      lock.unlock()
      dataTask.cancel()
      return
    }
    fd = clientFd
    carry.append(contentsOf: data)
    dvaPatchMp4Hev1ToHvc1Bytes(&carry)
    let keepTail = 512
    if carry.count > keepTail {
      let emitCount = carry.count - keepTail
      toWrite = Array(carry[0..<emitCount])
      carry = Array(carry[emitCount..<carry.count])
    }
    lock.unlock()

    if let slice = toWrite, !slice.isEmpty, fd >= 0 {
      if !dvaWriteAll(fd, slice) {
        lock.lock()
        aborted = true
        lock.unlock()
        dataTask.cancel()
      }
    }
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    var rem: [UInt8] = []
    var needErrResp = false
    var fd: Int32 = -1
    lock.lock()
    fd = clientFd
    if !closed && fd >= 0 {
      if !headersSent && !aborted {
        needErrResp = true
      } else if !aborted && !carry.isEmpty {
        dvaPatchMp4Hev1ToHvc1Bytes(&carry)
        rem = carry
        carry.removeAll(keepingCapacity: false)
      }
    }
    lock.unlock()

    if fd >= 0 {
      if needErrResp {
        dvaSendHttpText(clientFd: fd, statusLine: "502 Bad Gateway", body: "Upstream MP4 unavailable")
      } else if !rem.isEmpty {
        _ = dvaWriteAll(fd, rem)
      }
    }
    cleanupResources()
  }
}

private func dvaHandleOnlineMp4Proxy(clientFd: Int32, rawTarget: String, method: String, headerLines: [String]) -> Bool {
  let query = dvaParseQueryParams(rawTarget)
  guard let srcStr = query["src"], let srcURL = dvaMakeSafeURL(srcStr) else {
    dvaSendHttpText(clientFd: clientFd, statusLine: "400 Bad Request", body: "Missing src")
    return false
  }

  var rangeHeaderValue: String? = nil
  for line in headerLines.dropFirst() {
    if let colonIdx = line.firstIndex(of: ":") {
      let key = line[..<colonIdx].trimmingCharacters(in: .whitespaces).lowercased()
      if key == "range" {
        rangeHeaderValue = line[line.index(after: colonIdx)...].trimmingCharacters(in: .whitespaces)
        break
      }
    }
  }

  let config = URLSessionConfiguration.ephemeral
  config.requestCachePolicy = .reloadIgnoringLocalAndRemoteCacheData
  config.urlCache = nil
  config.timeoutIntervalForRequest = 20
  config.timeoutIntervalForResource = 3600
  config.waitsForConnectivity = true
  config.networkServiceType = .avStreaming
  config.allowsExpensiveNetworkAccess = true
  config.allowsConstrainedNetworkAccess = true
#if canImport(Network)
  if #available(iOS 17.0, macOS 14.0, tvOS 17.0, *) {
    if let spec = dvaGetSharedProxySpec(), let proxyConfig = dvaMakeProxyConfiguration(spec) {
      config.proxyConfigurations = [proxyConfig]
    }
  }
#endif

  var req = URLRequest(url: srcURL)
  req.httpMethod = method
  req.timeoutInterval = 20
  req.setValue("https://dangvietanh.com/", forHTTPHeaderField: "Referer")
  req.setValue("https://dangvietanh.com", forHTTPHeaderField: "Origin")
  req.setValue("*/*", forHTTPHeaderField: "Accept")
  req.setValue("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1", forHTTPHeaderField: "User-Agent")
  if let rangeHeaderValue, !rangeHeaderValue.isEmpty {
    req.setValue(rangeHeaderValue, forHTTPHeaderField: "Range")
  }

  dvaSetSocketTimeouts(clientFd, seconds: 15)
  let delegateQueue = OperationQueue()
  delegateQueue.name = "com.dangvietanh.dvaplay.mp4proxy.stream"
  delegateQueue.maxConcurrentOperationCount = 1
  delegateQueue.qualityOfService = .userInitiated
  let delegate = DvaMp4ProxyStreamDelegate(clientFd: clientFd, isHead: method == "HEAD")
  let session = URLSession(configuration: config, delegate: delegate, delegateQueue: delegateQueue)
  let task = session.dataTask(with: req)
  delegate.start(session: session, task: task)
  return true
}

private func dvaParseByteRange(_ rangeHeader: String, fileSize: Int64) -> (start: Int64, end: Int64)? {
  guard fileSize > 0 else { return nil }
  let trimmed = rangeHeader.trimmingCharacters(in: .whitespacesAndNewlines)
  guard trimmed.lowercased().hasPrefix("bytes=") else { return nil }
  let rawSpec = String(trimmed.dropFirst(6)).split(separator: ",").first.map(String.init) ?? ""
  let parts = rawSpec.split(separator: "-", maxSplits: 1, omittingEmptySubsequences: false)
  guard parts.count == 2 else { return nil }
  let startStr = String(parts[0]).trimmingCharacters(in: .whitespaces)
  let endStr = String(parts[1]).trimmingCharacters(in: .whitespaces)

  if startStr.isEmpty {
    guard let suffixLen = Int64(endStr), suffixLen > 0 else { return nil }
    let start = max(Int64(0), fileSize - suffixLen)
    return (start, fileSize - 1)
  }

  guard let start = Int64(startStr), start >= 0, start < fileSize else {
    return nil
  }
  if endStr.isEmpty {
    return (start, fileSize - 1)
  }
  guard let reqEnd = Int64(endStr) else { return nil }
  let end = min(reqEnd, fileSize - 1)
  guard end >= start else { return nil }
  return (start, end)
}

private func dvaHandleMediaClient(clientFd: Int32, rootDirURL: URL, localPort: UInt16) {
  dvaConfigureSocketNoSigPipe(clientFd)
  dvaSetSocketTimeouts(clientFd, seconds: 15)
  var clientOwnershipTransferred = false
  defer {
    if !clientOwnershipTransferred {
      _ = Darwin.shutdown(clientFd, SHUT_RDWR)
      _ = Darwin.close(clientFd)
    }
  }

  var reqBuf = [UInt8]()
  reqBuf.reserveCapacity(1024)
  var temp = [UInt8](repeating: 0, count: 2048)
  var headerEndIndex: Int? = nil

  while reqBuf.count < 16384 {
    let n = temp.withUnsafeMutableBytes { rawBuf -> Int in
      guard let base = rawBuf.baseAddress else { return -1 }
      return Darwin.recv(clientFd, base, rawBuf.count, 0)
    }
    if n < 0 {
      if errno == EINTR { continue }
      return
    }
    if n == 0 {
      return
    }
    reqBuf.append(contentsOf: temp[0..<n])
    if reqBuf.count >= 4 {
      for i in 0...(reqBuf.count - 4) {
        if reqBuf[i] == 13 && reqBuf[i + 1] == 10 && reqBuf[i + 2] == 13 && reqBuf[i + 3] == 10 {
          headerEndIndex = i
          break
        }
      }
    }
    if headerEndIndex != nil {
      break
    }
  }

  guard let endIdx = headerEndIndex else { return }
  let headerStr = String(decoding: reqBuf[0..<endIdx], as: UTF8.self)
  let headerLines = headerStr.components(separatedBy: "\\r\\n")
  guard let requestLine = headerLines.first else {
    dvaSendHttpText(clientFd: clientFd, statusLine: "400 Bad Request", body: "Bad Request")
    return
  }

  let reqTokens = requestLine.split(separator: " ", omittingEmptySubsequences: true)
  guard reqTokens.count >= 2 else {
    dvaSendHttpText(clientFd: clientFd, statusLine: "400 Bad Request", body: "Bad Request")
    return
  }

  let method = String(reqTokens[0]).uppercased()
  let rawTarget = String(reqTokens[1])

  if method == "OPTIONS" {
    dvaSendHttpText(clientFd: clientFd, statusLine: "204 No Content")
    return
  }

  guard method == "GET" || method == "HEAD" else {
    dvaSendHttpText(clientFd: clientFd, statusLine: "405 Method Not Allowed", body: "Method Not Allowed")
    return
  }

  let pathOnly = rawTarget.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false).first.map(String.init) ?? rawTarget
  if pathOnly == "/ping" || pathOnly == "/hls-pip/ping" {
    dvaSendHttpText(
      clientFd: clientFd,
      statusLine: "200 OK",
      body: "ok",
      contentType: "text/plain; charset=utf-8",
      headOnly: method == "HEAD"
    )
    return
  }
  if pathOnly == "/mp4-proxy" {
    if dvaHandleOnlineMp4Proxy(clientFd: clientFd, rawTarget: rawTarget, method: method, headerLines: headerLines) {
      clientOwnershipTransferred = true
    }
    return
  }
  if pathOnly.hasPrefix("/hls-pip/") {
    dvaHandleOnlineHlsPip(clientFd: clientFd, subPath: pathOnly, rawTarget: rawTarget, method: method, localPort: localPort)
    return
  }

  guard pathOnly.hasPrefix("/offline/") else {
    dvaSendHttpText(clientFd: clientFd, statusLine: "404 Not Found", body: "Not Found")
    return
  }

  let rawRelPath = String(pathOnly.dropFirst("/offline/".count))
  guard let decodedRelPath = rawRelPath.removingPercentEncoding,
        !decodedRelPath.isEmpty,
        !decodedRelPath.hasPrefix("/"),
        !decodedRelPath.contains("..") else {
    dvaSendHttpText(clientFd: clientFd, statusLine: "403 Forbidden", body: "Forbidden")
    return
  }

  let candidateURL = rootDirURL.appendingPathComponent(decodedRelPath).standardizedFileURL
  let basePrefix = rootDirURL.path.hasSuffix("/") ? rootDirURL.path : (rootDirURL.path + "/")
  guard candidateURL.path.hasPrefix(basePrefix) else {
    dvaSendHttpText(clientFd: clientFd, statusLine: "403 Forbidden", body: "Forbidden")
    return
  }

  let fileNameLower = candidateURL.lastPathComponent.lowercased()
  let itemDirURL = candidateURL.deletingLastPathComponent().standardizedFileURL
  if fileNameLower == "pip_master.m3u8" {
    if dvaServeOfflinePipMaster(clientFd: clientFd, itemDirURL: itemDirURL, method: method) {
      return
    }
  } else if fileNameLower == "pip_video.m3u8" {
    let idxURL = itemDirURL.appendingPathComponent("index.m3u8").standardizedFileURL
    if idxURL.path.hasPrefix(basePrefix),
       let rawM3u8 = try? String(contentsOf: idxURL, encoding: .utf8) {
      let vodBody = dvaNormalizeVodMediaPlaylist(rawM3u8, baseURL: nil)
      dvaSendHttpText(
        clientFd: clientFd,
        statusLine: "200 OK",
        body: vodBody,
        contentType: "application/vnd.apple.mpegurl",
        headOnly: method == "HEAD"
      )
      return
    }
  } else if fileNameLower.hasPrefix("pip_sub_") && fileNameLower.hasSuffix(".m3u8") {
    let inner = String(fileNameLower.dropFirst("pip_sub_".count).dropLast(".m3u8".count))
    let parts = inner.split(separator: "_", omittingEmptySubsequences: false)
    if parts.count == 4 {
      let lang = String(parts[0])
      let dur = Double(parts[1]) ?? 10800.0
      let ptsStr = String(parts[2])
      let fmp4Str = String(parts[3])
      let m3u8Body = dvaBuildCleanVttMediaPlaylist(
        prefix: "pip_seg_\\(lang)_\\(ptsStr)_\\(fmp4Str)",
        durationSec: dur
      )
      dvaSendHttpText(
        clientFd: clientFd,
        statusLine: "200 OK",
        body: m3u8Body,
        contentType: "application/vnd.apple.mpegurl",
        headOnly: method == "HEAD"
      )
      return
    }
  } else if fileNameLower.hasPrefix("pip_seg_") && fileNameLower.hasSuffix(".webvtt") {
    let inner = String(fileNameLower.dropFirst("pip_seg_".count).dropLast(".webvtt".count))
    let parts = inner.split(separator: "_", omittingEmptySubsequences: false)
    if parts.count == 5,
       let pts = UInt64(parts[1]),
       let ss = Double(parts[3]),
       let se = Double(parts[4]) {
      let lang = String(parts[0]).lowercased()
      let fmp4Flag = String(parts[2]) == "1"
      var fileCues: [DvaServerPipCue] = []
      let candidateNames = (lang == "vi") ? ["sub_vi.vtt", "sub_vn.vtt"] : ["sub_\\(lang).vtt"]
      for subFile in candidateNames {
        let subURL = itemDirURL.appendingPathComponent(subFile).standardizedFileURL
        if subURL.path.hasPrefix(basePrefix),
           let rawVtt = try? String(contentsOf: subURL, encoding: .utf8) {
          fileCues = dvaParseVttTextToCues(rawVtt)
          if !fileCues.isEmpty { break }
        }
      }
      let liveCues = dvaGetServerPipCuesSnapshot()
      let activeCues: [DvaServerPipCue] = (lang != "en" && !liveCues.isEmpty) ? liveCues : (!fileCues.isEmpty ? fileCues : liveCues)
      let segBody = dvaBuildVttSegmentBody(
        cues: activeCues,
        segStart: ss,
        segEnd: se,
        mpegtsPts: pts,
        isFmp4: fmp4Flag
      )
      dvaSendHttpText(
        clientFd: clientFd,
        statusLine: "200 OK",
        body: segBody,
        contentType: "text/vtt",
        headOnly: method == "HEAD"
      )
      return
    }
  } else if fileNameLower == "pip_sub.m3u8" {
    let query = dvaParseQueryParams(rawTarget)
    let subFile = query["file"] ?? "sub_vi.vtt"
    guard !subFile.isEmpty, !subFile.contains("/"), !subFile.contains("..") else {
      dvaSendHttpText(clientFd: clientFd, statusLine: "403 Forbidden", body: "Forbidden")
      return
    }
    let dur = Double(query["dur"] ?? "") ?? 10800.0
    let ptsStr = query["pts"] ?? "0"
    let lang = query["lang"] ?? "vi"
    let fmp4 = query["fmp4"] ?? "0"
    let segUri = "pip_sub_seg.vtt?file=\\(dvaPercentEncodeQueryVal(subFile))&lang=\\(dvaPercentEncodeQueryVal(lang))&pts=\\(dvaPercentEncodeQueryVal(ptsStr))&fmp4=\\(dvaPercentEncodeQueryVal(fmp4))"
    let m3u8Body = dvaBuildVttMediaPlaylist(vttUri: segUri, durationSec: dur)
    dvaSendHttpText(
      clientFd: clientFd,
      statusLine: "200 OK",
      body: m3u8Body,
      contentType: "application/vnd.apple.mpegurl",
      headOnly: method == "HEAD"
    )
    return
  } else if fileNameLower == "pip_sub_seg.vtt" {
    let query = dvaParseQueryParams(rawTarget)
    let subFile = query["file"] ?? "sub_vi.vtt"
    guard !subFile.isEmpty, !subFile.contains("/"), !subFile.contains("..") else {
      dvaSendHttpText(clientFd: clientFd, statusLine: "403 Forbidden", body: "Forbidden")
      return
    }
    let lang = (query["lang"] ?? "vi").lowercased()
    let pts = UInt64(query["pts"] ?? "") ?? 0
    let fmp4Flag = (query["fmp4"] ?? "0") == "1"
    let ss = Double(query["ss"] ?? "") ?? 0.0
    let se = Double(query["se"] ?? "") ?? 21600.0

    var fileCues: [DvaServerPipCue] = []
    let subURL = itemDirURL.appendingPathComponent(subFile).standardizedFileURL
    if subURL.path.hasPrefix(basePrefix),
       let rawVtt = try? String(contentsOf: subURL, encoding: .utf8) {
      fileCues = dvaParseVttTextToCues(rawVtt)
    }
    let liveCues = dvaGetServerPipCuesSnapshot()
    let activeCues: [DvaServerPipCue] = (lang != "en" && !liveCues.isEmpty) ? liveCues : (!fileCues.isEmpty ? fileCues : liveCues)
    let segBody = dvaBuildVttSegmentBody(
      cues: activeCues,
      segStart: ss,
      segEnd: se,
      mpegtsPts: pts,
      isFmp4: fmp4Flag
    )
    dvaSendHttpText(
      clientFd: clientFd,
      statusLine: "200 OK",
      body: segBody,
      contentType: "text/vtt",
      headOnly: method == "HEAD"
    )
    return
  } else if fileNameLower == "pip_sub.vtt" {
    let query = dvaParseQueryParams(rawTarget)
    let subFile = query["file"] ?? "sub_vi.vtt"
    guard !subFile.isEmpty, !subFile.contains("/"), !subFile.contains("..") else {
      dvaSendHttpText(clientFd: clientFd, statusLine: "403 Forbidden", body: "Forbidden")
      return
    }
    let subURL = itemDirURL.appendingPathComponent(subFile).standardizedFileURL
    guard subURL.path.hasPrefix(basePrefix),
          let rawVtt = try? String(contentsOf: subURL, encoding: .utf8) else {
      dvaSendHttpText(clientFd: clientFd, statusLine: "404 Not Found", body: "Not Found")
      return
    }
    let pts = UInt64(query["pts"] ?? "") ?? 0
    let normalizedVtt = dvaNormalizeHlsVtt(rawVtt, mpegtsPts: pts)
    dvaSendHttpText(
      clientFd: clientFd,
      statusLine: "200 OK",
      body: normalizedVtt,
      contentType: "text/vtt",
      headOnly: method == "HEAD"
    )
    return
  }

  var isDir: ObjCBool = false
  guard FileManager.default.fileExists(atPath: candidateURL.path, isDirectory: &isDir),
        !isDir.boolValue else {
    dvaSendHttpText(clientFd: clientFd, statusLine: "404 Not Found", body: "Not Found")
    return
  }

  guard let attrs = try? FileManager.default.attributesOfItem(atPath: candidateURL.path),
        let sizeNumber = attrs[.size] as? NSNumber else {
    dvaSendHttpText(clientFd: clientFd, statusLine: "404 Not Found", body: "Not Found")
    return
  }
  let fileSize = sizeNumber.int64Value

  var rangeHeaderValue: String? = nil
  for line in headerLines.dropFirst() {
    if let colonIdx = line.firstIndex(of: ":") {
      let key = line[..<colonIdx].trimmingCharacters(in: .whitespaces).lowercased()
      if key == "range" {
        rangeHeaderValue = line[line.index(after: colonIdx)...].trimmingCharacters(in: .whitespaces)
        break
      }
    }
  }

  let mimeType = dvaMimeTypeForExtension(candidateURL.pathExtension)
  var startOffset: Int64 = 0
  var endOffset: Int64 = fileSize > 0 ? (fileSize - 1) : -1
  var isPartial = false

  if let rangeHeaderValue {
    if let parsed = dvaParseByteRange(rangeHeaderValue, fileSize: fileSize) {
      startOffset = parsed.start
      endOffset = parsed.end
      isPartial = true
    } else {
      dvaSendHttpText(
        clientFd: clientFd,
        statusLine: "416 Range Not Satisfiable",
        extraHeaders: ["Content-Range: bytes */\\(fileSize)"]
      )
      return
    }
  }

  let contentLength: Int64 = (fileSize > 0 && endOffset >= startOffset) ? (endOffset - startOffset + 1) : 0
  var respHeaders = [
    isPartial ? "HTTP/1.1 206 Partial Content" : "HTTP/1.1 200 OK",
    "Access-Control-Allow-Origin: *",
    "Access-Control-Allow-Methods: GET, HEAD, OPTIONS",
    "Access-Control-Allow-Headers: Range, Origin, Content-Type, Accept",
    "Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges",
    "Accept-Ranges: bytes",
    "Cache-Control: no-cache",
    "Content-Type: \\(mimeType)",
    "Content-Length: \\(contentLength)",
    "Connection: close"
  ]
  if isPartial {
    respHeaders.append("Content-Range: bytes \\(startOffset)-\\(endOffset)/\\(fileSize)")
  }
  let headerBytes = Array((respHeaders.joined(separator: "\\r\\n") + "\\r\\n\\r\\n").utf8)
  guard dvaWriteAll(clientFd, headerBytes) else { return }

  if method == "HEAD" || contentLength <= 0 {
    return
  }

  guard let fh = FileHandle(forReadingAtPath: candidateURL.path) else {
    return
  }
  defer {
    try? fh.close()
  }

  do {
    try fh.seek(toOffset: UInt64(startOffset))
    dvaSetSocketTimeouts(clientFd, seconds: 120)
    let isMp4File = candidateURL.pathExtension.lowercased() == "mp4"
    var remaining = contentLength
    if isMp4File {
      var validEmittedCarry: [UInt8] = []
      while remaining > 0 {
        let chunkSize = Int(min(Int64(65536), remaining))
        guard let data = try fh.read(upToCount: chunkSize), !data.isEmpty else {
          break
        }
        remaining -= Int64(data.count)
        validEmittedCarry.append(contentsOf: data)
        if remaining == 0 {
          if let lookahead = try? fh.read(upToCount: 512), !lookahead.isEmpty {
            var withLookahead = validEmittedCarry
            withLookahead.append(contentsOf: lookahead)
            dvaPatchMp4Hev1ToHvc1Bytes(&withLookahead)
            validEmittedCarry = Array(withLookahead.prefix(validEmittedCarry.count))
          } else {
            dvaPatchMp4Hev1ToHvc1Bytes(&validEmittedCarry)
          }
          if !validEmittedCarry.isEmpty {
            _ = dvaWriteAll(clientFd, validEmittedCarry)
          }
          validEmittedCarry.removeAll(keepingCapacity: false)
        } else {
          dvaPatchMp4Hev1ToHvc1Bytes(&validEmittedCarry)
          if validEmittedCarry.count > 512 {
            let emitCount = validEmittedCarry.count - 512
            let slice = Array(validEmittedCarry[0..<emitCount])
            validEmittedCarry = Array(validEmittedCarry[emitCount..<validEmittedCarry.count])
            if !dvaWriteAll(clientFd, slice) {
              break
            }
          }
        }
      }
    } else {
      while remaining > 0 {
        let chunkSize = Int(min(Int64(65536), remaining))
        guard let data = try fh.read(upToCount: chunkSize), !data.isEmpty else {
          break
        }
        let sentOk = dvaWriteAll(clientFd, Array(data))
        if !sentOk {
          break
        }
        remaining -= Int64(data.count)
      }
    }
  } catch {}
}

/**
 * In-app loopback HTTP/1.1 range & CORS media server on 127.0.0.1:<localPort>
 * serving downloaded HLS (.m3u8/.ts), MP4, VTT subtitles, and posters directly from disk.
 */
private final class DvaLocalMediaServer: @unchecked Sendable {
  private static let acceptQueue = DispatchQueue(
    label: "com.dangvietanh.dvaplay.mediaserver.accept",
    qos: .userInitiated,
    attributes: .concurrent
  )
  private static let clientQueue = DispatchQueue(
    label: "com.dangvietanh.dvaplay.mediaserver.client",
    qos: .userInitiated,
    attributes: .concurrent
  )

  let rootDirURL: URL
  var rootDirPath: String { rootDirURL.path }
  private var _localPort: UInt16 = 0
  private var listenFd: Int32 = -1
  private let lock = NSLock()
  private var stopped = false
  private var acceptRunning = false
  private var fgObserverTokens: [NSObjectProtocol] = []

  var localPort: UInt16 {
    lock.lock()
    defer { lock.unlock() }
    return _localPort
  }

  var isHealthy: Bool {
    lock.lock()
    defer { lock.unlock() }
    if stopped || !acceptRunning || listenFd < 0 || _localPort == 0 {
      return false
    }
    var soErr: Int32 = 0
    var soLen = socklen_t(MemoryLayout<Int32>.size)
    return Darwin.getsockopt(listenFd, SOL_SOCKET, SO_ERROR, &soErr, &soLen) == 0 && soErr == 0
  }

  init?(rootPath: String, preferredPort: UInt16 = 0) {
    let cleanRoot = rootPath.hasSuffix("/") && rootPath.count > 1 ? String(rootPath.dropLast()) : rootPath
    let rootURL = URL(fileURLWithPath: cleanRoot).standardizedFileURL
    self.rootDirURL = rootURL
    self._localPort = preferredPort

    guard ensureListening(forceRebind: false) else {
      return nil
    }

#if os(iOS) && canImport(UIKit)
    let nc = NotificationCenter.default
    let recoverIfNeeded: @Sendable (Bool) -> Void = { [weak self] verifyLoopback in
      guard let self else { return }
      if self.isHealthy {
        if verifyLoopback {
          DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self else { return }
            let portNow = self.localPort
            if portNow == 0 || !dvaProbeLoopbackPortConnectable(portNow) {
              _ = self.ensureListening(forceRebind: false)
            }
          }
        }
        return
      }
      DispatchQueue.global(qos: .userInitiated).async { [weak self] in
        guard let self else { return }
        _ = self.ensureListening(forceRebind: false)
      }
    }
    let t1 = nc.addObserver(
      forName: UIApplication.willEnterForegroundNotification,
      object: nil,
      queue: nil
    ) { _ in
      recoverIfNeeded(true)
    }
    let t2 = nc.addObserver(
      forName: UIApplication.didBecomeActiveNotification,
      object: nil,
      queue: nil
    ) { _ in
      recoverIfNeeded(true)
    }
    let t3 = nc.addObserver(
      forName: Notification.Name("${DVA_ENSURE_MEDIA_SERVERS_NOTIF}"),
      object: nil,
      queue: nil
    ) { _ in
      recoverIfNeeded(false)
    }
    self.fgObserverTokens = [t1, t2, t3]
#endif
  }

  @discardableResult
  func ensureListening(forceRebind: Bool = false) -> Bool {
    lock.lock()
    if stopped {
      lock.unlock()
      return false
    }
    if acceptRunning && listenFd >= 0 && _localPort > 0 {
      var soErr: Int32 = 0
      var soLen = socklen_t(MemoryLayout<Int32>.size)
      if Darwin.getsockopt(listenFd, SOL_SOCKET, SO_ERROR, &soErr, &soLen) == 0 && soErr == 0 {
        lock.unlock()
        return true
      }
    }
    _ = forceRebind
    let staleFd = listenFd
    listenFd = -1
    acceptRunning = false
    let prefPort = _localPort
    lock.unlock()

    if staleFd >= 0 {
      _ = Darwin.shutdown(staleFd, SHUT_RDWR)
      _ = Darwin.close(staleFd)
    }

    guard let bound = dvaBindLoopbackListenSocket(preferredPort: prefPort) else {
      return false
    }

    lock.lock()
    if stopped {
      lock.unlock()
      _ = Darwin.close(bound.fd)
      return false
    }
    listenFd = bound.fd
    _localPort = bound.port
    acceptRunning = true
    lock.unlock()

    let activeFd = bound.fd
    Self.acceptQueue.async { [weak self] in
      while true {
        let cFd = Darwin.accept(activeFd, nil, nil)
        if cFd < 0 {
          if errno == EINTR { continue }
          break
        }
        guard let strongSelf = self, !strongSelf.isStopped else {
          _ = Darwin.close(cFd)
          break
        }
        let targetRoot = strongSelf.rootDirURL
        let boundPort = strongSelf.localPort
        Self.clientQueue.async {
          dvaHandleMediaClient(clientFd: cFd, rootDirURL: targetRoot, localPort: boundPort)
        }
      }
      self?.handleAcceptExited(exitedFd: activeFd)
    }
    return true
  }

  private func handleAcceptExited(exitedFd: Int32) {
    lock.lock()
    if listenFd == exitedFd {
      listenFd = -1
      acceptRunning = false
      _ = Darwin.shutdown(exitedFd, SHUT_RDWR)
      _ = Darwin.close(exitedFd)
    }
    let shouldHeal = !stopped
    lock.unlock()

    if shouldHeal {
      DispatchQueue.global(qos: .userInitiated).asyncAfter(deadline: .now() + 0.04) { [weak self] in
        guard let self, !self.isStopped else { return }
        _ = self.ensureListening(forceRebind: true)
      }
    }
  }

  private var isStopped: Bool {
    lock.lock()
    defer { lock.unlock() }
    return stopped
  }

  func stop() {
    lock.lock()
    if stopped {
      lock.unlock()
      return
    }
    stopped = true
    acceptRunning = false
    let fd = listenFd
    listenFd = -1
    let tokens = fgObserverTokens
    fgObserverTokens = []
    lock.unlock()
    for t in tokens {
      NotificationCenter.default.removeObserver(t)
    }
    if fd >= 0 {
      _ = Darwin.shutdown(fd, SHUT_RDWR)
      _ = Darwin.close(fd)
    }
  }

  deinit {
    stop()
  }
}

#if canImport(Network)
@available(iOS 17.0, macOS 14.0, tvOS 17.0, *)
private func dvaMakeProxyConfiguration(_ spec: DvaProxySpec) -> ProxyConfiguration? {
  guard let nwPort = NWEndpoint.Port(rawValue: spec.port) else {
    return nil
  }
  let endpoint = NWEndpoint.hostPort(host: NWEndpoint.Host(spec.host), port: nwPort)
  var proxyConfig = ProxyConfiguration(httpCONNECTProxy: endpoint, tlsOptions: nil)
  proxyConfig.excludedDomains = ["127.0.0.1", "localhost"]
  if !spec.username.isEmpty || !spec.password.isEmpty {
    proxyConfig.applyCredential(username: spec.username, password: spec.password)
  }
  return proxyConfig
}
#endif

private func dvaApplyWebKitProxy(_ spec: DvaProxySpec?, completion: @escaping @Sendable () -> Void) {
  DispatchQueue.main.async {
    MainActor.assumeIsolated {
#if os(iOS) && canImport(WebKit) && canImport(Network)
      if #available(iOS 17.0, *) {
        if let spec, let proxyConfig = dvaMakeProxyConfiguration(spec) {
          WKWebsiteDataStore.default().proxyConfigurations = [proxyConfig]
        } else {
          WKWebsiteDataStore.default().proxyConfigurations = []
        }
      }
#endif
    }
    completion()
  }
}

private func dvaEncodeProxyTestResult(
  success: Bool,
  latencyMs: Int,
  webLatencyMs: Int? = nil,
  exitIp: String?,
  error: String?
) -> String {
  var dict: [String: Any] = [
    "success": success,
    "latency_ms": latencyMs
  ]
  if let webLatencyMs {
    dict["web_latency_ms"] = webLatencyMs
  }
  if let exitIp {
    dict["exit_ip"] = exitIp
  }
  if let error {
    dict["error"] = error
  }
  if let data = try? JSONSerialization.data(withJSONObject: dict),
     let json = String(data: data, encoding: .utf8) {
    return json
  }
  return "{\\"success\\":false,\\"latency_ms\\":0,\\"error\\":\\"Lỗi xử lý kết quả kiểm tra proxy.\\"}"
}

private func dvaProbeHttpConnectHandshake(
  spec: DvaProxySpec,
  targetHost: String,
  targetPort: UInt16,
  timeoutMs: Int32
) -> (ok: Bool, latencyMs: Int, error: String?) {
  let startNs = DispatchTime.now().uptimeNanoseconds
  let upstreamFd = dvaConnectUpstream(host: spec.host, port: spec.port, timeoutMs: timeoutMs)
  if upstreamFd < 0 {
    let nowNs = DispatchTime.now().uptimeNanoseconds
    let diffNs = nowNs >= startNs ? nowNs - startNs : 0
    let elapsedMs = max(1, Int(diffNs / 1_000_000))
    return (false, elapsedMs, "Không thể kết nối tới máy chủ Proxy.")
  }
  defer {
    _ = Darwin.close(upstreamFd)
  }

  let timeoutSec = max(1, Int((timeoutMs + 999) / 1000))
  dvaSetSocketTimeouts(upstreamFd, seconds: timeoutSec)

  var headerLines = [
    "CONNECT \\(targetHost):\\(targetPort) HTTP/1.1",
    "Host: \\(targetHost):\\(targetPort)",
    "Proxy-Connection: Keep-Alive"
  ]
  if !spec.username.isEmpty || !spec.password.isEmpty {
    let credData = Data("\\(spec.username):\\(spec.password)".utf8)
    let credB64 = credData.base64EncodedString()
    headerLines.append("Proxy-Authorization: Basic \\(credB64)")
  }
  let requestStr = headerLines.joined(separator: "\\r\\n") + "\\r\\n\\r\\n"
  guard dvaWriteAll(upstreamFd, Array(requestStr.utf8)) else {
    let nowNs = DispatchTime.now().uptimeNanoseconds
    let diffNs = nowNs >= startNs ? nowNs - startNs : 0
    let elapsedMs = max(1, Int(diffNs / 1_000_000))
    return (false, elapsedMs, "Không thể gửi yêu cầu bắt tay tới máy chủ Proxy.")
  }

  var respBuf = [UInt8]()
  respBuf.reserveCapacity(1024)
  var temp = [UInt8](repeating: 0, count: 1024)
  var headerEndIndex: Int? = nil

  while respBuf.count < 4096 {
    let n = temp.withUnsafeMutableBytes { rawBuf -> Int in
      guard let base = rawBuf.baseAddress else { return -1 }
      return Darwin.recv(upstreamFd, base, rawBuf.count, 0)
    }
    if n < 0 {
      if errno == EINTR { continue }
      break
    }
    if n == 0 {
      break
    }
    respBuf.append(contentsOf: temp[0..<n])
    if respBuf.count >= 4 {
      for i in 0...(respBuf.count - 4) {
        if respBuf[i] == 13 && respBuf[i + 1] == 10 && respBuf[i + 2] == 13 && respBuf[i + 3] == 10 {
          headerEndIndex = i
          break
        }
      }
    }
    if headerEndIndex != nil {
      break
    }
  }

  let nowNs = DispatchTime.now().uptimeNanoseconds
  let diffNs = nowNs >= startNs ? nowNs - startNs : 0
  let elapsedMs = max(1, Int(diffNs / 1_000_000))

  guard !respBuf.isEmpty else {
    return (false, elapsedMs, "Máy chủ Proxy không phản hồi bắt tay HTTP CONNECT.")
  }

  let headerSlice = headerEndIndex != nil ? Array(respBuf[0..<headerEndIndex!]) : respBuf
  let respStr = String(decoding: headerSlice, as: UTF8.self)
  let firstLine = respStr.components(separatedBy: "\\r\\n").first?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
  if firstLine.hasPrefix("HTTP/1.0 200") || firstLine.hasPrefix("HTTP/1.1 200") || firstLine.hasPrefix("HTTP/2 200") {
    return (true, elapsedMs, nil)
  }
  if firstLine.hasPrefix("HTTP/1.0 407") || firstLine.hasPrefix("HTTP/1.1 407") {
    return (false, elapsedMs, "Sai tài khoản (TK) hoặc mật khẩu (MK) của máy chủ Proxy.")
  }
  return (false, elapsedMs, "Máy chủ Proxy từ chối kết nối (\\(firstLine.isEmpty ? "unknown" : firstLine)).")
}

private func dvaRunProxyProbe(
  relay: DvaLocalProxyRelay,
  urls: [String],
  index: Int,
  connectLatencyMs: Int? = nil,
  completion: @escaping @Sendable (String) -> Void
) {
  if index >= urls.count {
    relay.stop()
    completion(dvaEncodeProxyTestResult(
      success: false,
      latencyMs: 0,
      exitIp: nil,
      error: "Không thể kết nối qua proxy."
    ))
    return
  }

  guard let url = URL(string: urls[index]) else {
    dvaRunProxyProbe(relay: relay, urls: urls, index: index + 1, completion: completion)
    return
  }

  let config = URLSessionConfiguration.ephemeral
  config.requestCachePolicy = .reloadIgnoringLocalAndRemoteCacheData
  config.urlCache = nil
  config.httpShouldSetCookies = false
  config.httpCookieStorage = nil
  config.timeoutIntervalForRequest = 3
  config.timeoutIntervalForResource = 3.5

#if canImport(Network)
  if #available(iOS 17.0, macOS 14.0, tvOS 17.0, *) {
    guard let proxyConfig = dvaMakeProxyConfiguration(relay.localProxySpec) else {
      relay.stop()
      completion(dvaEncodeProxyTestResult(
        success: false,
        latencyMs: 0,
        exitIp: nil,
        error: "Địa chỉ hoặc cổng proxy không hợp lệ."
      ))
      return
    }
    config.proxyConfigurations = [proxyConfig]
  } else {
    relay.stop()
    completion(dvaEncodeProxyTestResult(
      success: false,
      latencyMs: 0,
      exitIp: nil,
      error: "Kết nối Proxy trực tiếp yêu cầu iOS 17.0 trở lên."
    ))
    return
  }
#else
  relay.stop()
  completion(dvaEncodeProxyTestResult(
    success: false,
    latencyMs: 0,
    exitIp: nil,
    error: "Thiết bị không hỗ trợ Network Proxy."
  ))
  return
#endif

  var req = URLRequest(url: url)
  req.timeoutInterval = 3
  req.cachePolicy = .reloadIgnoringLocalAndRemoteCacheData

  let startNs = DispatchTime.now().uptimeNanoseconds
  let session = URLSession(configuration: config)
  let task = session.dataTask(with: req) { data, response, error in
    defer {
      session.finishTasksAndInvalidate()
    }
    let nowNs = DispatchTime.now().uptimeNanoseconds
    let diffNs = nowNs >= startNs ? nowNs - startNs : 0
    let elapsedMs = max(1, Int(diffNs / 1_000_000))

    if relay.sawAuthFailure {
      relay.stop()
      completion(dvaEncodeProxyTestResult(
        success: false,
        latencyMs: elapsedMs,
        exitIp: nil,
        error: "Sai tài khoản (TK) hoặc mật khẩu (MK) của máy chủ Proxy."
      ))
      return
    }

    if let error {
      if index + 1 < urls.count {
        dvaRunProxyProbe(relay: relay, urls: urls, index: index + 1, connectLatencyMs: connectLatencyMs, completion: completion)
      } else {
        relay.stop()
        completion(dvaEncodeProxyTestResult(
          success: false,
          latencyMs: connectLatencyMs ?? elapsedMs,
          webLatencyMs: elapsedMs,
          exitIp: nil,
          error: "Không thể kết nối qua proxy (\\(error.localizedDescription))."
        ))
      }
      return
    }

    let statusCode = (response as? HTTPURLResponse)?.statusCode ?? 0
    if statusCode >= 200 && statusCode < 400 {
      var exitIp: String? = nil
      if let data,
         let parsed = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
         let ip = parsed["ip"] as? String,
         !ip.isEmpty {
        exitIp = ip
      }
      relay.stop()
      completion(dvaEncodeProxyTestResult(
        success: true,
        latencyMs: connectLatencyMs ?? elapsedMs,
        webLatencyMs: elapsedMs,
        exitIp: exitIp,
        error: nil
      ))
      return
    }

    if index + 1 < urls.count {
      dvaRunProxyProbe(relay: relay, urls: urls, index: index + 1, connectLatencyMs: connectLatencyMs, completion: completion)
    } else {
      relay.stop()
      completion(dvaEncodeProxyTestResult(
        success: false,
        latencyMs: connectLatencyMs ?? elapsedMs,
        webLatencyMs: elapsedMs,
        exitIp: nil,
        error: "Không thể kết nối qua proxy (HTTP \\(statusCode))."
      ))
    }
  }
  task.resume()
}`
  );

  updated = updated.replace(
    classTarget,
    `private func dvaReadEmbeddedMobileProvision() -> [String: Any]? {
  guard let provUrl = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision"),
        let data = try? Data(contentsOf: provUrl),
        let startMarker = "<?xml".data(using: .utf8),
        let endMarker = "</plist>".data(using: .utf8),
        let startRange = data.range(of: startMarker),
        let endRange = data.range(of: endMarker, options: .backwards, in: startRange.lowerBound..<data.endIndex),
        startRange.lowerBound < endRange.upperBound else {
    return nil
  }
  let xmlData = data.subdata(in: startRange.lowerBound..<endRange.upperBound)
  guard let plistObj = try? PropertyListSerialization.propertyList(from: xmlData, options: [], format: nil),
        let dict = plistObj as? [String: Any] else {
    return nil
  }
  return dict
}

private func dvaBuildSigningInfoJson() -> String {
  let infoDict = Bundle.main.infoDictionary ?? [:]
  let infoTeamId = (infoDict["DvaSignedTeamId"] as? String) ?? ""
  let bundleId = Bundle.main.bundleIdentifier ?? ""
  let profile = dvaReadEmbeddedMobileProvision()

  var hasEmbeddedProfile = false
  var teamId = infoTeamId
  var teamName = ""
  var expiresAt = ""
  var notExpired = false
  var ttl = 0

  if let profile {
    hasEmbeddedProfile = true
    ttl = (profile["TimeToLive"] as? Int) ?? ((profile["TimeToLive"] as? NSNumber)?.intValue ?? 0)
    if let teamArr = profile["TeamIdentifier"] as? [String], let firstTeam = teamArr.first, !firstTeam.isEmpty {
      teamId = firstTeam
    }
    teamName = (profile["TeamName"] as? String) ?? ""
    if let expDate = profile["ExpirationDate"] as? Date {
      expiresAt = ISO8601DateFormatter().string(from: expDate)
      notExpired = expDate > Date()
      if ttl <= 0 {
        let baseDate = (profile["CreationDate"] as? Date) ?? Date()
        ttl = max(0, Int(expDate.timeIntervalSince(baseDate) / 86400.0))
      }
    } else {
      notExpired = ttl > 7
    }
  }

  let isCustomSignedBundle = !bundleId.isEmpty && bundleId != "com.dangvietanh.dvaplay" && bundleId != "host.exp.Exponent"
  let isP12Signed = hasEmbeddedProfile && notExpired && (ttl > 7 || isCustomSignedBundle)

  let payload: [String: Any] = [
    "isP12Signed": isP12Signed,
    "canDirectInstall": isP12Signed,
    "hasEmbeddedProfile": hasEmbeddedProfile,
    "notExpired": notExpired,
    "bundleId": bundleId,
    "teamId": teamId,
    "teamName": teamName,
    "expiresAt": expiresAt,
    "ttlDays": ttl
  ]
  if let data = try? JSONSerialization.data(withJSONObject: payload),
     let str = String(data: data, encoding: .utf8) {
    return str
  }
  return "{\\"isP12Signed\\":false,\\"canDirectInstall\\":false,\\"hasEmbeddedProfile\\":false,\\"notExpired\\":false,\\"bundleId\\":\\"\\",\\"teamId\\":\\"\\",\\"teamName\\":\\"\\",\\"expiresAt\\":\\"\\",\\"ttlDays\\":0}"
}

private func dvaMakeSilentWavData() -> Data {
  let sampleRate: UInt32 = 8000
  let numChannels: UInt16 = 1
  let bitsPerSample: UInt16 = 16
  let numSamples: UInt32 = 8000
  let dataSize: UInt32 = numSamples * UInt32(numChannels) * UInt32(bitsPerSample / 8)
  let byteRate: UInt32 = sampleRate * UInt32(numChannels) * UInt32(bitsPerSample / 8)
  let blockAlign: UInt16 = numChannels * (bitsPerSample / 8)
  let chunkSize: UInt32 = 36 + dataSize

  var header = Data()
  header.append(contentsOf: "RIFF".utf8)
  var cs = chunkSize.littleEndian
  header.append(Data(bytes: &cs, count: 4))
  header.append(contentsOf: "WAVE".utf8)
  header.append(contentsOf: "fmt ".utf8)
  var sub1: UInt32 = UInt32(16).littleEndian
  header.append(Data(bytes: &sub1, count: 4))
  var audioFmt: UInt16 = UInt16(1).littleEndian
  header.append(Data(bytes: &audioFmt, count: 2))
  var ch = numChannels.littleEndian
  header.append(Data(bytes: &ch, count: 2))
  var sr = sampleRate.littleEndian
  header.append(Data(bytes: &sr, count: 4))
  var br = byteRate.littleEndian
  header.append(Data(bytes: &br, count: 4))
  var ba = blockAlign.littleEndian
  header.append(Data(bytes: &ba, count: 2))
  var bps = bitsPerSample.littleEndian
  header.append(Data(bytes: &bps, count: 2))
  header.append(contentsOf: "data".utf8)
  var ds = dataSize.littleEndian
  header.append(Data(bytes: &ds, count: 4))
  header.append(Data(count: Int(dataSize)))
  return header
}

private final class DvaBackgroundDownloadGuard: @unchecked Sendable {
  static let shared = DvaBackgroundDownloadGuard()

  private let lock = NSLock()
  private var activeChannels: Set<String> = []
  private var videoPlaybackActive = false
#if os(iOS) && canImport(UIKit) && canImport(AVFoundation)
  nonisolated(unsafe) private var bgTaskId: UIBackgroundTaskIdentifier = .invalid
  nonisolated(unsafe) private var silentPlayer: AVAudioPlayer? = nil
  nonisolated(unsafe) private var didActivateAudio = false
#endif

  var isActive: Bool {
    lock.lock()
    defer { lock.unlock() }
    return !activeChannels.isEmpty
  }

  var isVideoPlaybackActive: Bool {
    lock.lock()
    defer { lock.unlock() }
    return videoPlaybackActive
  }

  private init() {
#if os(iOS) && canImport(UIKit) && canImport(AVFoundation)
    let nc = NotificationCenter.default
    nc.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) { [weak self] _ in
      MainActor.assumeIsolated {
        guard let self, self.isActive else { return }
        self.ensureKeepAliveOnMain(needBgTask: true)
      }
    }
    nc.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
      MainActor.assumeIsolated {
        guard let self, self.isActive else { return }
        self.ensureKeepAliveOnMain(needBgTask: true)
      }
    }
    nc.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { [weak self] _ in
      MainActor.assumeIsolated {
        guard let self else { return }
        if self.isActive {
          self.endBgTaskOnly()
          self.ensureKeepAliveOnMain(needBgTask: false)
        }
      }
    }
    nc.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
      MainActor.assumeIsolated {
        guard let self else { return }
        if self.isActive {
          self.endBgTaskOnly()
          self.ensureKeepAliveOnMain(needBgTask: false)
        } else {
          self.stopKeepAliveOnMain(deactivateAudio: false)
        }
      }
    }
    nc.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] notif in
      let typeVal = (notif.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt) ?? 0
      MainActor.assumeIsolated {
        guard let self else { return }
        if let interType = AVAudioSession.InterruptionType(rawValue: typeVal) {
          if interType == .began {
            self.silentPlayer?.pause()
          } else if interType == .ended {
            if self.isActive {
              let inBg = UIApplication.shared.applicationState != .active
              self.ensureKeepAliveOnMain(needBgTask: inBg)
            }
          }
        }
      }
    }
    nc.addObserver(forName: AVAudioSession.mediaServicesWereResetNotification, object: nil, queue: .main) { [weak self] _ in
      MainActor.assumeIsolated {
        guard let self else { return }
        self.silentPlayer = nil
        if self.isActive {
          let inBg = UIApplication.shared.applicationState != .active
          self.ensureKeepAliveOnMain(needBgTask: inBg)
        }
      }
    }
#endif
  }

  func setActive(_ nextActive: Bool) {
    setChannelActive("offline", nextActive)
  }

  func setChannelActive(_ channel: String, _ nextActive: Bool) {
    let cleanChannel = channel.trimmingCharacters(in: .whitespacesAndNewlines)
    let key = cleanChannel.isEmpty ? "offline" : cleanChannel
    lock.lock()
    if nextActive {
      activeChannels.insert(key)
    } else {
      activeChannels.remove(key)
    }
    let anyActive = !activeChannels.isEmpty
    lock.unlock()
#if os(iOS) && canImport(UIKit) && canImport(AVFoundation)
    DispatchQueue.main.async {
      MainActor.assumeIsolated {
        if anyActive {
          // Activate audio session + inaudible player immediately in foreground BEFORE iOS locks or suspends
          let inBg = UIApplication.shared.applicationState != .active
          self.ensureKeepAliveOnMain(needBgTask: inBg)
        } else {
          self.stopKeepAliveOnMain(deactivateAudio: true)
        }
      }
    }
#endif
  }

  func setVideoPlaybackActive(_ nextPlaying: Bool) {
    lock.lock()
    videoPlaybackActive = nextPlaying
    lock.unlock()
#if os(iOS) && canImport(UIKit) && canImport(AVFoundation)
    DispatchQueue.main.async {
      MainActor.assumeIsolated {
        if nextPlaying {
          // Video player owns playback & PiP AVAudioSession exclusively; stop silent WAV without deactivating session
          self.stopKeepAliveOnMain(deactivateAudio: false)
        } else if self.isActive {
          let inBg = UIApplication.shared.applicationState != .active
          self.ensureKeepAliveOnMain(needBgTask: inBg)
        }
      }
    }
#endif
  }

#if os(iOS) && canImport(UIKit) && canImport(AVFoundation)
  @MainActor
  private func ensureKeepAliveOnMain(needBgTask: Bool) {
    guard isActive else { return }
    if needBgTask && bgTaskId == .invalid {
      bgTaskId = UIApplication.shared.beginBackgroundTask(withName: "DvaOfflineBackgroundDownload") { [weak self] in
        if Thread.isMainThread {
          MainActor.assumeIsolated {
            self?.endBgTaskOnly()
          }
        } else {
          DispatchQueue.main.async {
            MainActor.assumeIsolated {
              self?.endBgTaskOnly()
            }
          }
        }
      }
    }
    if self.isVideoPlaybackActive {
      // Never override AVAudioSession with .mixWithOthers or start silentPlayer while video/PiP playback is active
      if let p = silentPlayer, p.isPlaying {
        p.stop()
      }
      return
    }
    do {
      let session = AVAudioSession.sharedInstance()
      if session.category != .playback || !session.categoryOptions.contains(.mixWithOthers) {
        try session.setCategory(.playback, mode: .default, options: [.mixWithOthers])
      }
      try session.setActive(true)
      didActivateAudio = true
    } catch {}

    if silentPlayer == nil {
      let wavData = dvaMakeSilentWavData()
      if let p = try? AVAudioPlayer(data: wavData, fileTypeHint: AVFileType.wav.rawValue) {
        p.volume = 0.01
        p.numberOfLoops = -1
        p.prepareToPlay()
        silentPlayer = p
      }
    }
    if let p = silentPlayer {
      if p.volume < 0.005 {
        p.volume = 0.01
      }
      if !p.isPlaying {
        p.play()
      }
    }
  }

  @MainActor
  private func endBgTaskOnly() {
    if bgTaskId != .invalid {
      let taskToEnd = bgTaskId
      bgTaskId = .invalid
      UIApplication.shared.endBackgroundTask(taskToEnd)
    }
  }

  @MainActor
  private func stopKeepAliveOnMain(deactivateAudio: Bool) {
    if let p = silentPlayer, p.isPlaying {
      p.stop()
    }
    silentPlayer = nil
    endBgTaskOnly()
    if deactivateAudio && didActivateAudio && UIApplication.shared.applicationState != .active && !self.isVideoPlaybackActive {
      didActivateAudio = false
      try? AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation])
    } else {
      didActivateAudio = false
    }
  }
#endif
}

private final class DvaNetworkPathMonitor: @unchecked Sendable {
  static let shared = DvaNetworkPathMonitor()
  private let lock = NSLock()
  private var latestJson: String = "{\\"type\\":\\"unknown\\",\\"isWifi\\":false,\\"isCellular\\":false,\\"isExpensive\\":false,\\"isConstrained\\":false,\\"isConnected\\":true}"
  private var hasInitialPath = false
#if canImport(Network)
  private var monitor: NWPathMonitor?
  private let queue = DispatchQueue(label: "com.dangvietanh.dvaplay.netmon", qos: .utility)
  private let initSem = DispatchSemaphore(value: 0)
#endif

  private init() {
#if canImport(Network)
    let mon = NWPathMonitor()
    self.monitor = mon
    mon.pathUpdateHandler = { [weak self] path in
      guard let self else { return }
      let isConnected = (path.status == .satisfied || path.status == .requiresConnection)
      let isWifi = path.usesInterfaceType(.wifi)
      let isCellular = path.usesInterfaceType(.cellular)
      let isEthernet = path.usesInterfaceType(.wiredEthernet)
      let typeStr: String
      if path.status == .unsatisfied {
        typeStr = "none"
      } else if isWifi {
        typeStr = "wifi"
      } else if isCellular {
        typeStr = "cellular"
      } else if isEthernet {
        typeStr = "ethernet"
      } else {
        typeStr = "other"
      }
      let json = "{\\"type\\":\\"\\(typeStr)\\",\\"isWifi\\":\\(isWifi),\\"isCellular\\":\\(isCellular),\\"isExpensive\\":\\(path.isExpensive),\\"isConstrained\\":\\(path.isConstrained),\\"isConnected\\":\\(isConnected)}"
      self.lock.lock()
      let first = !self.hasInitialPath
      self.latestJson = json
      self.hasInitialPath = true
      self.lock.unlock()
      if first {
        self.initSem.signal()
      }
    }
    mon.start(queue: self.queue)
#endif
  }

  func getInfoJson() -> String {
    lock.lock()
    let ready = hasInitialPath
    var out = latestJson
    lock.unlock()
#if canImport(Network)
    if !ready {
      _ = initSem.wait(timeout: .now() + 0.15)
      lock.lock()
      out = latestJson
      lock.unlock()
    }
#endif
    return out
  }
}

#if os(iOS) && canImport(AuthenticationServices) && canImport(UIKit)
private final class DvaWebAuthSessionManager: NSObject, ASWebAuthenticationPresentationContextProviding, @unchecked Sendable {
  static let shared = DvaWebAuthSessionManager()
  private let lock = NSLock()
  private var activeSession: ASWebAuthenticationSession?

  func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    for scene in scenes {
      if let keyWin = scene.windows.first(where: { $0.isKeyWindow }) {
        return keyWin
      }
    }
    if let firstWin = scenes.first?.windows.first {
      return firstWin
    }
    return ASPresentationAnchor()
  }

  func open(url: URL, callbackScheme: String, promise: Promise) {
    DispatchQueue.main.async {
      self.lock.lock()
      self.activeSession?.cancel()
      self.activeSession = nil
      self.lock.unlock()

      let session = ASWebAuthenticationSession(
        url: url,
        callbackURLScheme: callbackScheme
      ) { [weak self] callbackURL, error in
        self?.lock.lock()
        self?.activeSession = nil
        self?.lock.unlock()

        if let cb = callbackURL {
          promise.resolve(cb.absoluteString)
          return
        }
        if let nsErr = error as NSError?,
           nsErr.domain == ASWebAuthenticationSessionErrorDomain,
           nsErr.code == ASWebAuthenticationSessionError.canceledLogin.rawValue {
          promise.resolve("")
          return
        }
        promise.reject("E_AUTH_SESSION", error?.localizedDescription ?? "Không thể mở phiên xác thực.")
      }
      session.presentationContextProvider = self
      session.prefersEphemeralWebBrowserSession = false

      self.lock.lock()
      self.activeSession = session
      self.lock.unlock()

      if !session.start() {
        self.lock.lock()
        self.activeSession = nil
        self.lock.unlock()
        promise.reject("E_AUTH_START", "Không thể khởi chạy trình xác thực Safari.")
      }
    }
  }
}
#endif

#if os(iOS) && canImport(UserNotifications) && canImport(UIKit)
internal final class DvaNotificationCenter: NSObject, UNUserNotificationCenterDelegate, @unchecked Sendable {
  static let shared = DvaNotificationCenter()
  static let bgRefreshId = "com.dangvietanh.dvaplay.notif-refresh"
  private static let updateReminderId = "dva-app-update-reminder"
  private static let smartReminderIds = ["dva-smart-new-1", "dva-smart-new-2", "dva-smart-resume-1", "dva-smart-resume-2"]
  private static let prefEnabledKey = "dva_movie_notif_enabled"
  private static let prefLastIdKey = "dva_movie_notif_last_id"
  private static let prefApiUrlKey = "dva_movie_notif_api_url"
  private static let defaultApiUrl = "https://dangvietanh.com/dva_ios/api/notifications.php"

  private let lock = NSLock()
  private var initialized = false
  private var bgRegistered = false
  private var pendingTapJson: String = ""
  private var smartScheduleGen: UInt64 = 0

  func registerLaunchHandlers() {
    ensureInitialized()
    lock.lock()
    let needBgReg = !bgRegistered
    bgRegistered = true
    lock.unlock()

#if canImport(BackgroundTasks)
    if needBgReg {
      _ = BGTaskScheduler.shared.register(forTaskWithIdentifier: Self.bgRefreshId, using: nil) { task in
        guard let refreshTask = task as? BGAppRefreshTask else {
          task.setTaskCompleted(success: false)
          return
        }
        DvaNotificationCenter.shared.handleBackgroundRefresh(task: refreshTask)
      }
    }
#endif
  }

  func ensureInitialized() {
    lock.lock()
    let already = initialized
    initialized = true
    lock.unlock()

    if !already {
      UNUserNotificationCenter.current().delegate = self
      NotificationCenter.default.addObserver(
        self,
        selector: #selector(handleDidEnterBackground),
        name: UIApplication.didEnterBackgroundNotification,
        object: nil
      )
    }
  }

  @objc private func handleDidEnterBackground() {
    scheduleBackgroundRefreshIfEnabled()
  }

  func scheduleBackgroundRefreshIfEnabled() {
#if canImport(BackgroundTasks)
    lock.lock()
    let isReg = bgRegistered
    lock.unlock()
    if !isReg {
      return
    }
    let enabled = UserDefaults.standard.bool(forKey: Self.prefEnabledKey)
    if !enabled {
      BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: Self.bgRefreshId)
      return
    }
    let req = BGAppRefreshTaskRequest(identifier: Self.bgRefreshId)
    req.earliestBeginDate = Date(timeIntervalSinceNow: 15 * 60)
    try? BGTaskScheduler.shared.submit(req)
#endif
  }

  func configureMovieNotifications(enabled: Bool, apiUrl: String, lastId: Int) -> Bool {
    ensureInitialized()
    let defaults = UserDefaults.standard
    defaults.set(enabled, forKey: Self.prefEnabledKey)
    let trimmedUrl = apiUrl.trimmingCharacters(in: .whitespacesAndNewlines)
    if !trimmedUrl.isEmpty {
      defaults.set(trimmedUrl, forKey: Self.prefApiUrlKey)
    }
    if lastId > 0 {
      let prev = defaults.integer(forKey: Self.prefLastIdKey)
      if lastId > prev {
        defaults.set(lastId, forKey: Self.prefLastIdKey)
      }
    }
    scheduleBackgroundRefreshIfEnabled()
    return true
  }

  func getMovieNotificationLastId() -> Int {
    return UserDefaults.standard.integer(forKey: Self.prefLastIdKey)
  }

  func consumePendingTapJson() -> String {
    lock.lock()
    let out = pendingTapJson
    pendingTapJson = ""
    lock.unlock()
    return out
  }

  func requestPermission(completion: @escaping @Sendable (String) -> Void) {
    ensureInitialized()
    UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { granted, _ in
      if granted {
        completion("granted")
      } else {
        UNUserNotificationCenter.current().getNotificationSettings { settings in
          completion(Self.mapAuthStatus(settings.authorizationStatus))
        }
      }
    }
  }

  func getPermissionStatus(completion: @escaping @Sendable (String) -> Void) {
    ensureInitialized()
    UNUserNotificationCenter.current().getNotificationSettings { settings in
      completion(Self.mapAuthStatus(settings.authorizationStatus))
    }
  }

  private static func mapAuthStatus(_ status: UNAuthorizationStatus) -> String {
    switch status {
    case .authorized, .provisional, .ephemeral:
      return "granted"
    case .denied:
      return "denied"
    case .notDetermined:
      return "notDetermined"
    @unknown default:
      return "notDetermined"
    }
  }

  func openAppSettings() -> Bool {
    DispatchQueue.main.async {
      if let url = URL(string: UIApplication.openSettingsURLString) {
        UIApplication.shared.open(url, options: [:], completionHandler: nil)
      }
    }
    return true
  }

  func postFromJson(_ payloadJson: String) -> Bool {
    ensureInitialized()
    guard let data = payloadJson.data(using: .utf8),
          let dict = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
      return false
    }
    let id = (dict["id"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "dva-notif-\\(Int(Date().timeIntervalSince1970))"
    let title = (dict["title"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "Đặng Việt Anh"
    let body = (dict["body"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    let imageUrl = (dict["imageUrl"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    let kind = (dict["kind"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "info"
    let videosId = (dict["videosId"] as? Int) ?? Int((dict["videosId"] as? Double) ?? 0)
    let url = (dict["url"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    let onlyWhenBackground = (dict["onlyWhenBackground"] as? Bool) ?? false
    let timeSensitive = (dict["timeSensitive"] as? Bool) ?? false

    DispatchQueue.main.async {
      if onlyWhenBackground && UIApplication.shared.applicationState == .active {
        return
      }
      self.deliverNotification(
        id: id,
        title: title,
        body: body,
        imageUrl: imageUrl,
        kind: kind,
        videosId: videosId,
        url: url,
        timeSensitive: timeSensitive,
        completion: nil
      )
    }
    return true
  }

  func scheduleUpdateReminder(enabled: Bool, versionName: String, body: String, url: String) -> Bool {
    ensureInitialized()
    let center = UNUserNotificationCenter.current()
    center.removePendingNotificationRequests(withIdentifiers: [Self.updateReminderId])
    center.removeDeliveredNotifications(withIdentifiers: [Self.updateReminderId])
    if !enabled {
      return true
    }

    let cleanVer = versionName.trimmingCharacters(in: .whitespacesAndNewlines)
    let title = cleanVer.isEmpty ? "Có bản cập nhật mới" : "Có bản cập nhật mới v\\(cleanVer)"
    let cleanBody = body.trimmingCharacters(in: .whitespacesAndNewlines)
    let finalBody = cleanBody.isEmpty
      ? "Phiên bản mới của Đặng Việt Anh đã sẵn sàng cài đặt trực tiếp trên iPhone của bạn."
      : cleanBody
    let cleanUrl = url.trimmingCharacters(in: .whitespacesAndNewlines)

    let enqueueRequest = {
      let content = UNMutableNotificationContent()
      content.title = title
      content.body = finalBody
      content.sound = .default
      content.interruptionLevel = .timeSensitive
      content.userInfo = [
        "kind": "update",
        "videosId": 0,
        "title": title,
        "url": cleanUrl
      ]
      let trigger = UNTimeIntervalNotificationTrigger(timeInterval: 5 * 3600, repeats: true)
      let req = UNNotificationRequest(identifier: Self.updateReminderId, content: content, trigger: trigger)
      center.add(req, withCompletionHandler: nil)
    }

    center.getNotificationSettings { settings in
      switch settings.authorizationStatus {
      case .authorized, .provisional, .ephemeral:
        enqueueRequest()
      case .notDetermined:
        center.requestAuthorization(options: [.alert, .sound, .badge]) { granted, _ in
          if granted {
            enqueueRequest()
          }
        }
      default:
        break
      }
    }
    return true
  }

  func syncSmartReminders(_ payloadJson: String) -> Bool {
    ensureInitialized()
    lock.lock()
    smartScheduleGen &+= 1
    let myGen = smartScheduleGen
    lock.unlock()

    let center = UNUserNotificationCenter.current()
    center.removePendingNotificationRequests(withIdentifiers: Self.smartReminderIds)
    center.removeDeliveredNotifications(withIdentifiers: Self.smartReminderIds)

    guard let data = payloadJson.data(using: .utf8),
          let dict = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
      return false
    }
    let enabled = (dict["enabled"] as? Bool) ?? false
    let rawItems = (dict["items"] as? [[String: Any]]) ?? []
    if !enabled || rawItems.isEmpty {
      return true
    }

    center.getNotificationSettings { settings in
      switch settings.authorizationStatus {
      case .authorized, .provisional, .ephemeral:
        DispatchQueue.global(qos: .utility).async {
          let capped = rawItems.prefix(4)
          for (idx, item) in capped.enumerated() {
            self.lock.lock()
            let stillValid = (self.smartScheduleGen == myGen)
            self.lock.unlock()
            if !stillValid { return }
            let id = (item["id"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
            let reqId = (id != nil && !id!.isEmpty) ? id! : "dva-smart-\\(idx + 1)"
            let title = ((item["title"] as? String) ?? "Đặng Việt Anh").trimmingCharacters(in: .whitespacesAndNewlines)
            let body = ((item["body"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let imageUrl = ((item["imageUrl"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let kind = ((item["kind"] as? String) ?? "smart_new").trimmingCharacters(in: .whitespacesAndNewlines)
            let videosId = (item["videosId"] as? Int) ?? Int((item["videosId"] as? Double) ?? 0)
            let streamCode = ((item["streamCode"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let resumeSec = (item["resumeSec"] as? Double) ?? Double((item["resumeSec"] as? Int) ?? 0)
            let delaySecRaw = (item["delaySec"] as? Double) ?? Double((item["delaySec"] as? Int) ?? 600)
            let delaySec = max(60.0, delaySecRaw)
            let url = ((item["url"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)

            let content = UNMutableNotificationContent()
            content.title = title.isEmpty ? "Đặng Việt Anh" : title
            content.body = body
            content.sound = .default
            content.userInfo = [
              "kind": kind,
              "videosId": videosId,
              "streamCode": streamCode,
              "resumeSec": resumeSec,
              "title": title,
              "url": url
            ]
            if let attachment = self.prepareAttachment(from: imageUrl) {
              content.attachments = [attachment]
            }
            self.lock.lock()
            let stillLatest = (self.smartScheduleGen == myGen)
            self.lock.unlock()
            if !stillLatest { return }
            let trigger = UNTimeIntervalNotificationTrigger(timeInterval: delaySec, repeats: false)
            let req = UNNotificationRequest(identifier: reqId, content: content, trigger: trigger)
            center.add(req, withCompletionHandler: nil)
          }
        }
      default:
        break
      }
    }
    return true
  }

  private func prepareAttachment(from imageUrl: String) -> UNNotificationAttachment? {
    let trimmed = imageUrl.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return nil }
    let tmpDir = FileManager.default.temporaryDirectory.appendingPathComponent("dva_notif_img", isDirectory: true)
    try? FileManager.default.createDirectory(at: tmpDir, withIntermediateDirectories: true)

    let lower = trimmed.lowercased()
    let ext = lower.contains(".png") ? "png" : "jpg"
    let destUrl = tmpDir.appendingPathComponent("\\(UUID().uuidString).\\(ext)")

    if trimmed.hasPrefix("file://"), let srcUrl = URL(string: trimmed) {
      do {
        try FileManager.default.copyItem(at: srcUrl, to: destUrl)
        return try UNNotificationAttachment(identifier: "poster", url: destUrl, options: nil)
      } catch {
        return nil
      }
    }

    guard (trimmed.hasPrefix("https://") || trimmed.hasPrefix("http://")),
          let remoteUrl = URL(string: trimmed) else {
      return nil
    }

    let cfg = URLSessionConfiguration.ephemeral
    cfg.timeoutIntervalForRequest = 4.0
    cfg.timeoutIntervalForResource = 5.0
    let session = URLSession(configuration: cfg)
    let sem = DispatchSemaphore(value: 0)
    var imgData: Data? = nil
    let task = session.dataTask(with: remoteUrl) { data, resp, _ in
      if let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
         let d = data, d.count > 256, d.count < 4_000_000 {
        imgData = d
      }
      sem.signal()
    }
    task.resume()
    _ = sem.wait(timeout: .now() + 5.0)
    session.finishTasksAndInvalidate()

    guard let validData = imgData else { return nil }
    do {
      try validData.write(to: destUrl, options: .atomic)
      return try UNNotificationAttachment(identifier: "poster", url: destUrl, options: nil)
    } catch {
      return nil
    }
  }

  private func deliverNotification(
    id: String,
    title: String,
    body: String,
    imageUrl: String,
    kind: String,
    videosId: Int,
    url: String,
    timeSensitive: Bool,
    completion: (@Sendable () -> Void)?
  ) {
    DispatchQueue.global(qos: .utility).async {
      let content = UNMutableNotificationContent()
      content.title = title.isEmpty ? "Đặng Việt Anh" : title
      content.body = body
      content.sound = .default
      content.userInfo = [
        "kind": kind,
        "videosId": videosId,
        "title": title,
        "url": url
      ]
      if timeSensitive {
        content.interruptionLevel = .timeSensitive
      }
      if let attachment = self.prepareAttachment(from: imageUrl) {
        content.attachments = [attachment]
      }
      let req = UNNotificationRequest(identifier: id, content: content, trigger: nil)
      UNUserNotificationCenter.current().add(req) { _ in
        completion?()
      }
    }
  }

#if canImport(BackgroundTasks)
  private func handleBackgroundRefresh(task: BGAppRefreshTask) {
    scheduleBackgroundRefreshIfEnabled()
    let defaults = UserDefaults.standard
    guard defaults.bool(forKey: Self.prefEnabledKey) else {
      task.setTaskCompleted(success: true)
      return
    }
    let lastId = defaults.integer(forKey: Self.prefLastIdKey)
    let baseUrl = defaults.string(forKey: Self.prefApiUrlKey) ?? Self.defaultApiUrl
    let sep = baseUrl.contains("?") ? "&" : "?"
    guard let pollUrl = URL(string: "\\(baseUrl)\\(sep)action=poll&since_id=\\(lastId)&limit=3") else {
      task.setTaskCompleted(success: false)
      return
    }

    let cfg = URLSessionConfiguration.ephemeral
    cfg.timeoutIntervalForRequest = 12
    cfg.timeoutIntervalForResource = 15
    let session = URLSession(configuration: cfg)
    let dataTask = session.dataTask(with: pollUrl) { data, _, error in
      defer { session.finishTasksAndInvalidate() }
      guard error == nil, let data = data,
            let root = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
            (root["success"] as? Bool) == true else {
        task.setTaskCompleted(success: false)
        return
      }
      let latestId = (root["latest_id"] as? Int) ?? Int((root["latest_id"] as? Double) ?? 0)
      if latestId > lastId {
        defaults.set(latestId, forKey: Self.prefLastIdKey)
      }
      guard let items = root["items"] as? [[String: Any]], !items.isEmpty else {
        task.setTaskCompleted(success: true)
        return
      }
      let group = DispatchGroup()
      for item in items {
        let nid = (item["id"] as? Int) ?? Int((item["id"] as? Double) ?? 0)
        let vid = (item["videos_id"] as? Int) ?? Int((item["videos_id"] as? Double) ?? 0)
        let title = (item["title"] as? String) ?? "Phim mới cập nhật"
        let body = (item["body"] as? String) ?? ""
        let img = (item["image_url"] as? String) ?? ""
        let url = (item["url"] as? String) ?? ""
        group.enter()
        self.deliverNotification(
          id: "dva-movie-\\(nid > 0 ? nid : Int(Date().timeIntervalSince1970))",
          title: title,
          body: body,
          imageUrl: img,
          kind: "movie",
          videosId: vid,
          url: url,
          timeSensitive: false
        ) {
          group.leave()
        }
      }
      group.notify(queue: .global(qos: .utility)) {
        task.setTaskCompleted(success: true)
      }
    }
    task.expirationHandler = {
      dataTask.cancel()
    }
    dataTask.resume()
  }
#endif

  nonisolated func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    willPresent notification: UNNotification,
    withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    let kind = (notification.request.content.userInfo["kind"] as? String) ?? ""
    if kind == "download" || kind == "update" || kind == "smart_new" || kind == "smart_resume" {
      completionHandler([])
    } else {
      completionHandler([.banner, .list, .sound])
    }
  }

  nonisolated func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    didReceive response: UNNotificationResponse,
    withCompletionHandler completionHandler: @escaping () -> Void
  ) {
    let info = response.notification.request.content.userInfo
    let resumeSec = (info["resumeSec"] as? Double) ?? Double((info["resumeSec"] as? Int) ?? 0)
    let payload: [String: Any] = [
      "kind": (info["kind"] as? String) ?? "",
      "videosId": (info["videosId"] as? Int) ?? 0,
      "streamCode": (info["streamCode"] as? String) ?? "",
      "resumeSec": resumeSec,
      "title": (info["title"] as? String) ?? "",
      "url": (info["url"] as? String) ?? ""
    ]
    if let data = try? JSONSerialization.data(withJSONObject: payload),
       let jsonStr = String(data: data, encoding: .utf8) {
      self.lock.lock()
      self.pendingTapJson = jsonStr
      self.lock.unlock()
    }
    completionHandler()
  }
}
#endif

// MARK: - DVA LAN P2P Sync (Discovery, HTTP Server & Streaming Transfer)

private func dvaLanHmacSha256Hex(key: String, message: String) -> String {
  let keyData = Data(key.utf8)
  let msgData = Data(message.utf8)
  var digest = [UInt8](repeating: 0, count: Int(CC_SHA256_DIGEST_LENGTH))
  keyData.withUnsafeBytes { keyPtr in
    msgData.withUnsafeBytes { msgPtr in
      CCHmac(
        CCHmacAlgorithm(kCCHmacAlgSHA256),
        keyPtr.baseAddress,
        keyData.count,
        msgPtr.baseAddress,
        msgData.count,
        &digest
      )
    }
  }
  return digest.map { String(format: "%02x", $0) }.joined()
}

private func dvaLanConstantTimeEquals(_ a: String, _ b: String) -> Bool {
  let aBytes = Array(a.utf8)
  let bBytes = Array(b.utf8)
  if aBytes.count != bBytes.count {
    return false
  }
  var diff: UInt8 = 0
  for i in 0..<aBytes.count {
    diff |= aBytes[i] ^ bBytes[i]
  }
  return diff == 0
}

private func dvaLanLocalWifiIps() -> [String] {
  var addrs: [String] = []
  var ifaddr: UnsafeMutablePointer<ifaddrs>? = nil
  guard getifaddrs(&ifaddr) == 0, let firstAddr = ifaddr else {
    return addrs
  }
  defer { freeifaddrs(ifaddr) }
  var ptr: UnsafeMutablePointer<ifaddrs>? = firstAddr
  while let current = ptr {
    let flags = Int32(current.pointee.ifa_flags)
    let isUp = (flags & IFF_UP) != 0
    let isLoopback = (flags & IFF_LOOPBACK) != 0
    if isUp && !isLoopback, let sa = current.pointee.ifa_addr, sa.pointee.sa_family == UInt8(AF_INET) {
      let name = String(cString: current.pointee.ifa_name)
      var hostBuf = [CChar](repeating: 0, count: Int(NI_MAXHOST))
      let res = getnameinfo(
        sa,
        socklen_t(sa.pointee.sa_len),
        &hostBuf,
        socklen_t(hostBuf.count),
        nil,
        0,
        NI_NUMERICHOST
      )
      if res == 0 {
        let ip = String(cString: hostBuf)
        if !ip.isEmpty && !ip.hasPrefix("169.254.") {
          if name == "en0" {
            addrs.insert(ip, at: 0)
          } else if !addrs.contains(ip) {
            addrs.append(ip)
          }
        }
      }
    }
    ptr = current.pointee.ifa_next
  }
  return addrs
}

private func dvaLanNormalizeFsPath(_ raw: String) -> String {
  let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
  if trimmed.hasPrefix("file://"), let u = URL(string: trimmed) {
    return u.path
  }
  return trimmed
}

private func dvaLanBindAnySocket(preferredPort: UInt16) -> (fd: Int32, port: UInt16)? {
  let tryBind = { (reqPort: UInt16) -> (fd: Int32, port: UInt16)? in
    let fd = Darwin.socket(AF_INET, SOCK_STREAM, IPPROTO_TCP)
    if fd < 0 { return nil }
    dvaConfigureSocketNoSigPipe(fd)
    var reuse: Int32 = 1
    _ = Darwin.setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &reuse, socklen_t(MemoryLayout<Int32>.size))
    _ = Darwin.setsockopt(fd, SOL_SOCKET, SO_REUSEPORT, &reuse, socklen_t(MemoryLayout<Int32>.size))
    var addr = sockaddr_in()
    addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
    addr.sin_family = sa_family_t(AF_INET)
    addr.sin_port = reqPort.bigEndian
    addr.sin_addr.s_addr = INADDR_ANY.bigEndian
    let bindRes = withUnsafePointer(to: &addr) {
      $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
        Darwin.bind(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
      }
    }
    if bindRes != 0 || Darwin.listen(fd, 64) != 0 {
      _ = Darwin.close(fd)
      return nil
    }
    var bound = sockaddr_in()
    var len = socklen_t(MemoryLayout<sockaddr_in>.size)
    let nameRes = withUnsafeMutablePointer(to: &bound) {
      $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
        Darwin.getsockname(fd, $0, &len)
      }
    }
    if nameRes != 0 {
      _ = Darwin.close(fd)
      return nil
    }
    let port = UInt16(bigEndian: bound.sin_port)
    if port == 0 {
      _ = Darwin.close(fd)
      return nil
    }
    return (fd, port)
  }
  if preferredPort > 0, let exact = tryBind(preferredPort) {
    return exact
  }
  return tryBind(0)
}

private final class DvaLanHttpServer: @unchecked Sendable {
  private static let acceptQueue = DispatchQueue(label: "com.dangvietanh.dvaplay.lansync.http.accept", qos: .userInitiated)
  private static let clientQueue = DispatchQueue(label: "com.dangvietanh.dvaplay.lansync.http.client", qos: .userInitiated, attributes: .concurrent)

  private let lock = NSLock()
  private var listenFd: Int32 = -1
  private var _port: UInt16 = 0
  private var stopped = false

  private var rootDirPath: String = ""
  private var deviceId: String = ""
  private var deviceName: String = "iPhone"
  private var accountFp: String = ""
  private var lanSyncKey: String = ""
  private var catalogJson: String = "{\\"ok\\":true,\\"items\\":[]}"
  private var itemCount: Int = 0
  private var totalBytes: Double = 0
  private var pendingTriggers: [[String: Any]] = []

  var localPort: UInt16 {
    lock.lock()
    defer { lock.unlock() }
    return _port
  }

  func configure(rootPath: String, deviceId: String, deviceName: String, accountFp: String, lanSyncKey: String) {
    lock.lock()
    self.rootDirPath = dvaLanNormalizeFsPath(rootPath)
    self.deviceId = deviceId
    self.deviceName = deviceName
    self.accountFp = accountFp
    self.lanSyncKey = lanSyncKey
    lock.unlock()
  }

  func updateCatalog(_ json: String) {
    lock.lock()
    self.catalogJson = json.isEmpty ? "{\\"ok\\":true,\\"items\\":[]}" : json
    if let data = json.data(using: .utf8),
       let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
       let items = obj["items"] as? [[String: Any]] {
      self.itemCount = items.count
      var sum: Double = 0
      for it in items {
        sum += (it["size_bytes"] as? Double) ?? Double((it["size_bytes"] as? Int) ?? 0)
      }
      self.totalBytes = sum
    }
    lock.unlock()
  }

  func getCounts() -> (Int, Double) {
    lock.lock()
    defer { lock.unlock() }
    return (itemCount, totalBytes)
  }

  func consumePendingTriggersJson() -> String {
    lock.lock()
    let items = pendingTriggers
    pendingTriggers.removeAll()
    lock.unlock()
    if items.isEmpty {
      return "[]"
    }
    if let data = try? JSONSerialization.data(withJSONObject: items),
       let str = String(data: data, encoding: .utf8) {
      return str
    }
    return "[]"
  }

  @discardableResult
  func start(preferredPort: UInt16 = 45922) -> UInt16 {
    lock.lock()
    if listenFd >= 0 && _port > 0 && !stopped {
      let p = _port
      lock.unlock()
      return p
    }
    stopped = false
    lock.unlock()

    guard let bound = dvaLanBindAnySocket(preferredPort: preferredPort) else {
      return 0
    }
    lock.lock()
    if stopped {
      lock.unlock()
      _ = Darwin.close(bound.fd)
      return 0
    }
    self.listenFd = bound.fd
    self._port = bound.port
    lock.unlock()

    let activeFd = bound.fd
    Self.acceptQueue.async { [weak self] in
      while true {
        let cFd = Darwin.accept(activeFd, nil, nil)
        if cFd < 0 {
          if errno == EINTR { continue }
          break
        }
        guard let strongSelf = self, !strongSelf.isStopped else {
          _ = Darwin.close(cFd)
          break
        }
        Self.clientQueue.async {
          strongSelf.handleClient(clientFd: cFd)
        }
      }
    }
    return bound.port
  }

  private var isStopped: Bool {
    lock.lock()
    defer { lock.unlock() }
    return stopped
  }

  func stop() {
    lock.lock()
    stopped = true
    let fd = listenFd
    listenFd = -1
    _port = 0
    lock.unlock()
    if fd >= 0 {
      _ = Darwin.shutdown(fd, SHUT_RDWR)
      _ = Darwin.close(fd)
    }
  }

  private func verifyRequest(method: String, pathOnly: String, headers: [String: String]) -> Bool {
    lock.lock()
    let key = lanSyncKey
    lock.unlock()
    if key.isEmpty { return false }
    guard let tsStr = headers["x-dva-lan-ts"],
          let devId = headers["x-dva-lan-dev"],
          let sig = headers["x-dva-lan-sig"],
          let ts = Double(tsStr) else {
      return false
    }
    let now = Date().timeIntervalSince1970
    if abs(now - ts) > 180.0 {
      return false
    }
    let canonical = "\\(method.uppercased())\\n\\(pathOnly)\\n\\(Int(ts))\\n\\(devId)"
    let expected = dvaLanHmacSha256Hex(key: key, message: canonical)
    return dvaLanConstantTimeEquals(sig.lowercased(), expected.lowercased())
  }

  private func handleClient(clientFd: Int32) {
    dvaConfigureSocketNoSigPipe(clientFd)
    dvaSetSocketTimeouts(clientFd, seconds: 25)
    defer {
      _ = Darwin.shutdown(clientFd, SHUT_RDWR)
      _ = Darwin.close(clientFd)
    }

    var reqBuf = [UInt8]()
    reqBuf.reserveCapacity(4096)
    var temp = [UInt8](repeating: 0, count: 4096)
    var headerEndIdx: Int? = nil

    while reqBuf.count < 65536 {
      let n = temp.withUnsafeMutableBytes { rawBuf -> Int in
        guard let base = rawBuf.baseAddress else { return -1 }
        return Darwin.recv(clientFd, base, rawBuf.count, 0)
      }
      if n <= 0 {
        if n < 0 && errno == EINTR { continue }
        return
      }
      reqBuf.append(contentsOf: temp[0..<n])
      if reqBuf.count >= 4 {
        for i in 0...(reqBuf.count - 4) {
          if reqBuf[i] == 13 && reqBuf[i + 1] == 10 && reqBuf[i + 2] == 13 && reqBuf[i + 3] == 10 {
            headerEndIdx = i
            break
          }
        }
      }
      if headerEndIdx != nil { break }
    }
    guard let endIdx = headerEndIdx else { return }

    let headerStr = String(decoding: reqBuf[0..<endIdx], as: UTF8.self)
    var bodyBytes = Array(reqBuf[(endIdx + 4)..<reqBuf.count])
    let lines = headerStr.components(separatedBy: "\\r\\n")
    guard let reqLine = lines.first else { return }
    let reqParts = reqLine.split(separator: " ", maxSplits: 2, omittingEmptySubsequences: true)
    guard reqParts.count >= 2 else { return }
    let method = String(reqParts[0]).uppercased()
    let rawTarget = String(reqParts[1])
    let pathOnly = String(rawTarget.split(separator: "?", maxSplits: 1).first ?? Substring(rawTarget))

    var headers: [String: String] = [:]
    for line in lines.dropFirst() {
      if let colonIdx = line.firstIndex(of: ":") {
        let k = line[..<colonIdx].trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let v = line[line.index(after: colonIdx)...].trimmingCharacters(in: .whitespacesAndNewlines)
        headers[k] = v
      }
    }

    if let clStr = headers["content-length"], let cl = Int(clStr), cl > bodyBytes.count && cl <= 1048576 {
      while bodyBytes.count < cl {
        let n = temp.withUnsafeMutableBytes { rawBuf -> Int in
          guard let base = rawBuf.baseAddress else { return -1 }
          return Darwin.recv(clientFd, base, min(rawBuf.count, cl - bodyBytes.count), 0)
        }
        if n <= 0 { break }
        bodyBytes.append(contentsOf: temp[0..<n])
      }
    }

    if method == "GET" && pathOnly == "/api/lan/health" {
      dvaSendHttpText(clientFd: clientFd, statusLine: "200 OK", body: "{\\"ok\\":true,\\"protocol\\":1,\\"platform\\":\\"ios\\"}", contentType: "application/json; charset=utf-8")
      return
    }

    guard verifyRequest(method: method, pathOnly: pathOnly, headers: headers) else {
      dvaSendHttpText(clientFd: clientFd, statusLine: "403 Forbidden", body: "{\\"ok\\":false,\\"error\\":\\"FORBIDDEN\\"}", contentType: "application/json; charset=utf-8")
      return
    }

    if method == "GET" && pathOnly == "/api/lan/ping" {
      lock.lock()
      let did = deviceId
      let dname = deviceName
      let fp = accountFp
      let port = _port
      let cnt = itemCount
      let tot = totalBytes
      lock.unlock()
      let obj: [String: Any] = [
        "ok": true,
        "protocol": 1,
        "device_id": did,
        "device_name": dname,
        "platform": "ios",
        "account_fp": fp,
        "http_port": Int(port),
        "item_count": cnt,
        "total_bytes": tot
      ]
      let json = (try? String(data: JSONSerialization.data(withJSONObject: obj), encoding: .utf8)) ?? "{\\"ok\\":true}"
      dvaSendHttpText(clientFd: clientFd, statusLine: "200 OK", body: json, contentType: "application/json; charset=utf-8")
      return
    }

    if method == "GET" && pathOnly == "/api/lan/catalog" {
      lock.lock()
      let cJson = catalogJson
      lock.unlock()
      dvaSendHttpText(clientFd: clientFd, statusLine: "200 OK", body: cJson, contentType: "application/json; charset=utf-8")
      return
    }

    if method == "POST" && pathOnly == "/api/lan/trigger-pull" {
      if let obj = (try? JSONSerialization.jsonObject(with: Data(bodyBytes))) as? [String: Any] {
        lock.lock()
        pendingTriggers.append(obj)
        lock.unlock()
      }
      dvaSendHttpText(clientFd: clientFd, statusLine: "200 OK", body: "{\\"ok\\":true}", contentType: "application/json; charset=utf-8")
      return
    }

    if (method == "GET" || method == "HEAD") && pathOnly == "/api/lan/file" {
      let query = dvaParseQueryParams(rawTarget)
      let rawItemId = (query["itemId"] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
      let rawRel = (query["rel"] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
      let safeId = URL(fileURLWithPath: rawItemId).lastPathComponent
      let safeRel = URL(fileURLWithPath: rawRel).lastPathComponent
      lock.lock()
      let root = rootDirPath
      lock.unlock()

      guard !root.isEmpty, !safeId.isEmpty, !safeRel.isEmpty,
            !rawItemId.contains(".."), !rawRel.contains("..") else {
        dvaSendHttpText(clientFd: clientFd, statusLine: "400 Bad Request", body: "{\\"ok\\":false}", contentType: "application/json; charset=utf-8")
        return
      }

      let targetUrl = URL(fileURLWithPath: root).appendingPathComponent(safeId).appendingPathComponent(safeRel).standardizedFileURL
      let rootStd = URL(fileURLWithPath: root).standardizedFileURL.path
      let fullPath = targetUrl.path
      guard fullPath.hasPrefix(rootStd + "/"),
            FileManager.default.fileExists(atPath: fullPath),
            let attrs = try? FileManager.default.attributesOfItem(atPath: fullPath),
            let fileSizeNum = attrs[.size] as? NSNumber,
            let fh = FileHandle(forReadingAtPath: fullPath) else {
        dvaSendHttpText(clientFd: clientFd, statusLine: "404 Not Found", body: "{\\"ok\\":false}", contentType: "application/json; charset=utf-8")
        return
      }
      defer { try? fh.close() }

      let totalSize = fileSizeNum.int64Value
      let ext = targetUrl.pathExtension
      let contentType = dvaMimeTypeForExtension(ext)
      var startByte: Int64 = 0
      var endByte: Int64 = max(0, totalSize - 1)
      var isRange = false

      if let rangeHdr = headers["range"], rangeHdr.lowercased().hasPrefix("bytes=") {
        let spec = String(rangeHdr.dropFirst(6)).split(separator: ",", maxSplits: 1).first ?? ""
        let bounds = spec.split(separator: "-", maxSplits: 1, omittingEmptySubsequences: false)
        if bounds.count == 2 {
          let sStr = bounds[0].trimmingCharacters(in: .whitespacesAndNewlines)
          let eStr = bounds[1].trimmingCharacters(in: .whitespacesAndNewlines)
          if let sVal = Int64(sStr) {
            startByte = max(0, sVal)
            if let eVal = Int64(eStr) {
              endByte = min(totalSize - 1, eVal)
            }
            isRange = true
          }
        }
      }

      if totalSize > 0 && (startByte >= totalSize || endByte < startByte) {
        dvaSendHttpText(clientFd: clientFd, statusLine: "416 Range Not Satisfiable", body: "", contentType: contentType, extraHeaders: ["Content-Range: bytes */\\(totalSize)"])
        return
      }

      let respLen = totalSize == 0 ? 0 : (endByte - startByte + 1)
      var hdrLines = [
        isRange ? "HTTP/1.1 206 Partial Content" : "HTTP/1.1 200 OK",
        "Accept-Ranges: bytes",
        "Content-Type: \\(contentType)",
        "Content-Length: \\(respLen)",
        "Connection: close"
      ]
      if isRange {
        hdrLines.append("Content-Range: bytes \\(startByte)-\\(endByte)/\\(totalSize)")
      }
      let hdrBytes = Array((hdrLines.joined(separator: "\\r\\n") + "\\r\\n\\r\\n").utf8)
      if !dvaWriteAll(clientFd, hdrBytes) || method == "HEAD" || respLen == 0 {
        return
      }

      do {
        try fh.seek(toOffset: UInt64(startByte))
        var remaining = respLen
        let chunkCap = 524288
        while remaining > 0 {
          var stopWrite = false
          try autoreleasepool {
            let toRead = Int(min(Int64(chunkCap), remaining))
            if let data = try fh.read(upToCount: toRead), !data.isEmpty {
              let ok = data.withUnsafeBytes { rawBuf -> Bool in
                guard let base = rawBuf.baseAddress else { return false }
                var sent = 0
                let cnt = rawBuf.count
                while sent < cnt {
                  let n = Darwin.send(clientFd, base.advanced(by: sent), cnt - sent, 0)
                  if n < 0 {
                    if errno == EINTR { continue }
                    return false
                  }
                  if n == 0 { return false }
                  sent += n
                }
                return true
              }
              if !ok {
                stopWrite = true
              } else {
                remaining -= Int64(data.count)
              }
            } else {
              stopWrite = true
            }
          }
          if stopWrite { break }
        }
      } catch {}
      return
    }

    dvaSendHttpText(clientFd: clientFd, statusLine: "404 Not Found", body: "{\\"ok\\":false}", contentType: "application/json; charset=utf-8")
  }
}

private final class DvaLanDiscoveryManager: NSObject, @unchecked Sendable {
  private let lock = NSLock()
  private var udpFd: Int32 = -1
  private var running = false
  private var broadcastTimer: DispatchSourceTimer? = nil
#if canImport(Network)
  private var nwBrowser: Any? = nil
#endif
  private var netService: NetService? = nil

  private var deviceId: String = ""
  private var deviceName: String = "iPhone"
  private var accountFp: String = ""
  private var httpPort: UInt16 = 0
  private var itemCountProvider: (() -> (Int, Double))? = nil
  private var peers: [String: [String: Any]] = [:]

  func start(
    deviceId: String,
    deviceName: String,
    accountFp: String,
    httpPort: UInt16,
    itemCountProvider: @escaping @Sendable () -> (Int, Double)
  ) {
    stop()
    lock.lock()
    self.deviceId = deviceId
    self.deviceName = deviceName
    self.accountFp = accountFp
    self.httpPort = httpPort
    self.itemCountProvider = itemCountProvider
    self.running = true
    lock.unlock()

    startUdpSocket()
    startBonjour()

    let timer = DispatchSource.makeTimerSource(queue: DispatchQueue.global(qos: .utility))
    timer.schedule(deadline: .now() + 0.2, repeating: 4.5)
    timer.setEventHandler { [weak self] in
      self?.sendUdpDiscovery(wantReply: true)
      self?.pruneStalePeers()
    }
    lock.lock()
    self.broadcastTimer = timer
    lock.unlock()
    timer.resume()
  }

  func stop() {
    lock.lock()
    running = false
    let fd = udpFd
    udpFd = -1
    let timer = broadcastTimer
    broadcastTimer = nil
    let svc = netService
    netService = nil
#if canImport(Network)
    let br = nwBrowser as? NWBrowser
    nwBrowser = nil
#endif
    lock.unlock()

    timer?.cancel()
    if fd >= 0 {
      _ = Darwin.shutdown(fd, SHUT_RDWR)
      _ = Darwin.close(fd)
    }
    DispatchQueue.main.async {
      svc?.stop()
#if canImport(Network)
      br?.cancel()
#endif
    }
  }

  func getPeersJson() -> String {
    pruneStalePeers()
    lock.lock()
    let arr = Array(peers.values)
    lock.unlock()
    if let data = try? JSONSerialization.data(withJSONObject: arr),
       let s = String(data: data, encoding: .utf8) {
      return s
    }
    return "[]"
  }

  private func pruneStalePeers() {
    let now = Date().timeIntervalSince1970
    lock.lock()
    peers = peers.filter { (_, val) in
      let seen = (val["lastSeenSec"] as? Double) ?? 0
      return (now - seen) <= 20.0
    }
    lock.unlock()
  }

  private func buildDiscoveryBytes(wantReply: Bool) -> [UInt8]? {
    lock.lock()
    let did = deviceId
    let dname = deviceName
    let fp = accountFp
    let port = httpPort
    let prov = itemCountProvider
    lock.unlock()
    guard !did.isEmpty, !fp.isEmpty, port > 0 else { return nil }
    let (cnt, tot) = prov?() ?? (0, 0)
    let ips = dvaLanLocalWifiIps()
    let payload: [String: Any] = [
      "type": "DVA_LAN_DISCOVER_V1",
      "protocol": 1,
      "deviceId": did,
      "deviceName": dname,
      "platform": "ios",
      "ip": ips.first ?? "",
      "httpPort": Int(port),
      "accountFp": fp,
      "itemCount": cnt,
      "totalBytes": tot,
      "wantReply": wantReply
    ]
    guard let data = try? JSONSerialization.data(withJSONObject: payload) else { return nil }
    return [UInt8](data)
  }

  func sendUdpDiscovery(wantReply: Bool = true) {
    lock.lock()
    let fd = udpFd
    let isRunning = running
    lock.unlock()
    guard isRunning, fd >= 0, let bytes = buildDiscoveryBytes(wantReply: wantReply) else { return }

    var addr = sockaddr_in()
    addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
    addr.sin_family = sa_family_t(AF_INET)
    addr.sin_port = UInt16(45920).bigEndian
    addr.sin_addr.s_addr = inet_addr("255.255.255.255")

    bytes.withUnsafeBytes { rawBuf in
      guard let base = rawBuf.baseAddress else { return }
      withUnsafePointer(to: &addr) {
        $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { saPtr in
          _ = Darwin.sendto(fd, base, bytes.count, 0, saPtr, socklen_t(MemoryLayout<sockaddr_in>.size))
        }
      }
    }
  }

  private func startUdpSocket() {
    let fd = Darwin.socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP)
    if fd < 0 { return }
    var reuse: Int32 = 1
    _ = Darwin.setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &reuse, socklen_t(MemoryLayout<Int32>.size))
    _ = Darwin.setsockopt(fd, SOL_SOCKET, SO_REUSEPORT, &reuse, socklen_t(MemoryLayout<Int32>.size))
    _ = Darwin.setsockopt(fd, SOL_SOCKET, SO_BROADCAST, &reuse, socklen_t(MemoryLayout<Int32>.size))

    var addr = sockaddr_in()
    addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
    addr.sin_family = sa_family_t(AF_INET)
    addr.sin_port = UInt16(45920).bigEndian
    addr.sin_addr.s_addr = INADDR_ANY.bigEndian

    let bindRes = withUnsafePointer(to: &addr) {
      $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
        Darwin.bind(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
      }
    }
    if bindRes != 0 {
      // Fallback ephemeral port for outbound broadcast + replies if 45920 is held
      addr.sin_port = 0
      let retryBind = withUnsafePointer(to: &addr) {
        $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
          Darwin.bind(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
        }
      }
      if retryBind != 0 {
        _ = Darwin.close(fd)
        return
      }
    }

    lock.lock()
    self.udpFd = fd
    lock.unlock()

    DispatchQueue.global(qos: .utility).async { [weak self] in
      var buf = [UInt8](repeating: 0, count: 4096)
      while let strongSelf = self {
        strongSelf.lock.lock()
        let curFd = strongSelf.udpFd
        let active = strongSelf.running
        strongSelf.lock.unlock()
        if !active || curFd < 0 { break }

        var srcAddr = sockaddr_in()
        var srcLen = socklen_t(MemoryLayout<sockaddr_in>.size)
        let n = buf.withUnsafeMutableBytes { rawBuf -> Int in
          guard let base = rawBuf.baseAddress else { return -1 }
          return withUnsafeMutablePointer(to: &srcAddr) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { saPtr in
              Darwin.recvfrom(curFd, base, rawBuf.count, 0, saPtr, &srcLen)
            }
          }
        }
        if n <= 0 {
          if n < 0 && errno == EINTR { continue }
          break
        }
        var ipBuf = [CChar](repeating: 0, count: Int(INET_ADDRSTRLEN))
        var sinAddrCopy = srcAddr.sin_addr
        inet_ntop(AF_INET, &sinAddrCopy, &ipBuf, socklen_t(INET_ADDRSTRLEN))
        let senderIp = String(cString: ipBuf)
        let data = Data(buf[0..<n])
        strongSelf.handleIncomingPacket(data, senderIp: senderIp, senderAddr: srcAddr)
      }
    }
  }

  private func handleIncomingPacket(_ data: Data, senderIp: String, senderAddr: sockaddr_in) {
    guard let pkt = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
          (pkt["type"] as? String) == "DVA_LAN_DISCOVER_V1",
          let peerId = pkt["deviceId"] as? String,
          let peerFp = pkt["accountFp"] as? String else {
      return
    }
    lock.lock()
    let myId = deviceId
    let myFp = accountFp
    let fd = udpFd
    lock.unlock()
    if peerId.isEmpty || peerId == myId || peerFp != myFp {
      return
    }
    let peerPort = (pkt["httpPort"] as? Int) ?? 0
    let peerIp = (pkt["ip"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? senderIp
    if peerPort > 0 && !peerIp.isEmpty {
      lock.lock()
      peers[peerId] = [
        "deviceId": peerId,
        "deviceName": (pkt["deviceName"] as? String) ?? "DVA Play",
        "platform": (pkt["platform"] as? String) ?? "windows",
        "ip": peerIp,
        "httpPort": peerPort,
        "accountFp": peerFp,
        "itemCount": (pkt["itemCount"] as? Int) ?? 0,
        "totalBytes": (pkt["totalBytes"] as? Double) ?? Double((pkt["totalBytes"] as? Int) ?? 0),
        "lastSeenSec": Date().timeIntervalSince1970
      ]
      lock.unlock()
    }
    if (pkt["wantReply"] as? Bool) == true && fd >= 0, let replyBytes = buildDiscoveryBytes(wantReply: false) {
      var target = senderAddr
      replyBytes.withUnsafeBytes { rawBuf in
        guard let base = rawBuf.baseAddress else { return }
        withUnsafePointer(to: &target) {
          $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { saPtr in
            _ = Darwin.sendto(fd, base, replyBytes.count, 0, saPtr, socklen_t(MemoryLayout<sockaddr_in>.size))
          }
        }
      }
    }
  }

  private func startBonjour() {
    lock.lock()
    let did = deviceId
    let fp = accountFp
    let dname = deviceName
    let port = httpPort
    lock.unlock()
    guard !did.isEmpty, port > 0 else { return }

    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      let svc = NetService(domain: "local.", type: "_dvaplay-sync._tcp.", name: did, port: Int32(port))
      let txtDict: [String: Data] = [
        "fp": Data(fp.utf8),
        "did": Data(did.utf8),
        "name": Data(String(dname.prefix(40)).utf8),
        "plat": Data("ios".utf8)
      ]
      _ = svc.setTXTRecord(NetService.data(fromTXTRecord: txtDict))
      svc.publish()

#if canImport(Network)
      let params = NWParameters.tcp
      params.includePeerToPeer = true
      let browser = NWBrowser(for: .bonjourWithTXTRecord(type: "_dvaplay-sync._tcp", domain: "local."), using: params)
      browser.browseResultsChangedHandler = { [weak self] results, _ in
        guard let self else { return }
        self.lock.lock()
        let myFp = self.accountFp
        let myId = self.deviceId
        self.lock.unlock()
        for res in results {
          if case .bonjour(let txt) = res.metadata {
            let rFp = txt["fp"] ?? ""
            let rDid = txt["did"] ?? ""
            if !rDid.isEmpty && rDid != myId && rFp == myFp {
              // Trigger UDP unicast/broadcast refresh to pick up exact IPv4 quickly
              self.sendUdpDiscovery(wantReply: true)
            }
          }
        }
      }
      browser.start(queue: DispatchQueue.global(qos: .utility))
      self.lock.lock()
      self.nwBrowser = browser
      self.lock.unlock()
#endif
      self.lock.lock()
      self.netService = svc
      self.lock.unlock()
    }
  }
}

private final class DvaLanTransferTaskState: @unchecked Sendable {
  let taskId: String
  var bytesDone: Int64 = 0
  var totalBytes: Int64 = 0
  var speedBps: Double = 0
  var state: String = "running"
  var error: String = ""
  let startedAt: TimeInterval = Date().timeIntervalSince1970
  var cancelled: Bool = false
  weak var activeTask: URLSessionTask? = nil

  init(taskId: String, totalBytes: Int64) {
    self.taskId = taskId
    self.totalBytes = totalBytes
  }
}

private final class DvaLanDownloadDelegate: NSObject, URLSessionDataDelegate, @unchecked Sendable {
  let state: DvaLanTransferTaskState
  let fileHandle: FileHandle
  let lock = NSLock()
  var expectedLength: Int64
  let initialOffset: Int64
  let onFinish: (Error?) -> Void
  var finishedOnce = false

  init(
    state: DvaLanTransferTaskState,
    fileHandle: FileHandle,
    initialOffset: Int64,
    onFinish: @escaping (Error?) -> Void
  ) {
    self.state = state
    self.fileHandle = fileHandle
    self.initialOffset = initialOffset
    self.expectedLength = initialOffset
    self.onFinish = onFinish
    super.init()
  }

  func urlSession(
    _ session: URLSession,
    dataTask: URLSessionDataTask,
    didReceive response: URLResponse,
    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
  ) {
    if let httpRes = response as? HTTPURLResponse, httpRes.statusCode >= 400 {
      completionHandler(.cancel)
      finish(NSError(domain: "DvaLanDownload", code: httpRes.statusCode, userInfo: [NSLocalizedDescriptionKey: "HTTP_\\(httpRes.statusCode)"]))
      return
    }
    let contentLen = response.expectedContentLength
    if contentLen > 0 {
      let tot = initialOffset + contentLen
      lock.lock()
      expectedLength = tot
      state.totalBytes = tot
      lock.unlock()
    }
    completionHandler(.allow)
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    if state.cancelled {
      dataTask.cancel()
      return
    }
    do {
      try fileHandle.write(contentsOf: data)
      lock.lock()
      state.bytesDone += Int64(data.count)
      let elapsed = max(0.15, Date().timeIntervalSince1970 - state.startedAt)
      state.speedBps = Double(state.bytesDone - initialOffset) / elapsed
      lock.unlock()
    } catch {
      dataTask.cancel()
      finish(error)
    }
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    finish(error)
  }

  private func finish(_ err: Error?) {
    lock.lock()
    if finishedOnce {
      lock.unlock()
      return
    }
    finishedOnce = true
    lock.unlock()
    try? fileHandle.synchronize()
    try? fileHandle.close()
    onFinish(err)
  }
}

private final class DvaLanUploadDelegate: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
  let state: DvaLanTransferTaskState
  let baseOffset: Int64
  let lock = NSLock()
  let onFinish: (Error?) -> Void
  var finishedOnce = false

  init(state: DvaLanTransferTaskState, baseOffset: Int64, onFinish: @escaping (Error?) -> Void) {
    self.state = state
    self.baseOffset = baseOffset
    self.onFinish = onFinish
    super.init()
  }

  func urlSession(
    _ session: URLSession,
    task: URLSessionTask,
    didSendBodyData bytesSent: Int64,
    totalBytesSent: Int64,
    totalBytesExpectedToSend: Int64
  ) {
    lock.lock()
    state.bytesDone = baseOffset + totalBytesSent
    let elapsed = max(0.15, Date().timeIntervalSince1970 - state.startedAt)
    state.speedBps = Double(state.bytesDone) / elapsed
    lock.unlock()
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    lock.lock()
    if finishedOnce {
      lock.unlock()
      return
    }
    finishedOnce = true
    lock.unlock()
    if let err = error {
      onFinish(err)
      return
    }
    if let httpRes = task.response as? HTTPURLResponse, httpRes.statusCode >= 400 {
      onFinish(NSError(domain: "DvaLanUpload", code: httpRes.statusCode, userInfo: [NSLocalizedDescriptionKey: "HTTP_\\(httpRes.statusCode)"]))
      return
    }
    onFinish(nil)
  }
}

private final class DvaLanTransferEngine: @unchecked Sendable {
  static let shared = DvaLanTransferEngine()
  private let lock = NSLock()
  private var tasks: [String: DvaLanTransferTaskState] = [:]

  func getProgressJson(taskId: String) -> String {
    lock.lock()
    let st = tasks[taskId]
    let payload: [String: Any] = st != nil ? [
      "taskId": st!.taskId,
      "bytesDone": st!.bytesDone,
      "totalBytes": st!.totalBytes,
      "speedBps": st!.speedBps,
      "state": st!.state,
      "error": st!.error
    ] : [
      "taskId": taskId,
      "bytesDone": 0,
      "totalBytes": 0,
      "speedBps": 0,
      "state": "unknown",
      "error": ""
    ]
    lock.unlock()
    if let data = try? JSONSerialization.data(withJSONObject: payload),
       let str = String(data: data, encoding: .utf8) {
      return str
    }
    return "{}"
  }

  func cancel(taskId: String) -> Bool {
    lock.lock()
    let st = tasks[taskId]
    st?.cancelled = true
    st?.state = "cancelled"
    let t = st?.activeTask
    lock.unlock()
    t?.cancel()
    return st != nil
  }

  func downloadFile(
    sourceUrl: String,
    destPath: String,
    headersJson: String,
    resumeOffset: Int64,
    taskId: String,
    completion: @escaping @Sendable (Result<Int64, Error>) -> Void
  ) {
    let cleanDest = dvaLanNormalizeFsPath(destPath)
    guard let url = URL(string: sourceUrl) else {
      completion(.failure(NSError(domain: "DvaLanDownload", code: 1, userInfo: [NSLocalizedDescriptionKey: "URL không hợp lệ"])))
      return
    }

    let fm = FileManager.default
    let parentDir = URL(fileURLWithPath: cleanDest).deletingLastPathComponent().path
    do {
      try fm.createDirectory(atPath: parentDir, withIntermediateDirectories: true, attributes: nil)
      if resumeOffset <= 0 || !fm.fileExists(atPath: cleanDest) {
        if fm.fileExists(atPath: cleanDest) {
          try fm.removeItem(atPath: cleanDest)
        }
        fm.createFile(atPath: cleanDest, contents: nil, attributes: nil)
      }
      guard let fh = FileHandle(forUpdatingAtPath: cleanDest) else {
        throw NSError(domain: "DvaLanDownload", code: 2, userInfo: [NSLocalizedDescriptionKey: "Không thể mở tệp ghi"])
      }
      let effectiveOffset: Int64 = resumeOffset > 0 ? (Int64((try? fh.seekToEnd()) ?? 0)) : 0
      if effectiveOffset == 0 {
        try? fh.seek(toOffset: 0)
      }

      let st = DvaLanTransferTaskState(taskId: taskId, totalBytes: 0)
      st.bytesDone = effectiveOffset
      lock.lock()
      tasks[taskId] = st
      lock.unlock()

      var req = URLRequest(url: url, timeoutInterval: 60)
      req.httpMethod = "GET"
      if let hData = headersJson.data(using: .utf8),
         let hDict = (try? JSONSerialization.jsonObject(with: hData)) as? [String: String] {
        for (k, v) in hDict {
          req.setValue(v, forHTTPHeaderField: k)
        }
      }
      if effectiveOffset > 0 {
        req.setValue("bytes=\\(effectiveOffset)-", forHTTPHeaderField: "Range")
      }

      let cfg = URLSessionConfiguration.ephemeral
      cfg.timeoutIntervalForRequest = 30
      cfg.timeoutIntervalForResource = 3600
      let delegate = DvaLanDownloadDelegate(state: st, fileHandle: fh, initialOffset: effectiveOffset) { [weak self] err in
        self?.lock.lock()
        if let err {
          st.state = st.cancelled ? "cancelled" : "failed"
          st.error = err.localizedDescription
        } else {
          st.state = "completed"
        }
        st.activeTask = nil
        self?.lock.unlock()
        if let err {
          completion(.failure(err))
        } else {
          completion(.success(st.bytesDone))
        }
      }
      let sess = URLSession(configuration: cfg, delegate: delegate, delegateQueue: nil)
      let task = sess.dataTask(with: req)
      st.activeTask = task
      task.resume()
      sess.finishTasksAndInvalidate()
    } catch {
      completion(.failure(error))
    }
  }

  func uploadFile(
    filePath: String,
    targetUrl: String,
    headersJson: String,
    offset: Int64,
    taskId: String,
    completion: @escaping @Sendable (Result<Int64, Error>) -> Void
  ) {
    let cleanPath = dvaLanNormalizeFsPath(filePath)
    guard let baseUrl = URL(string: targetUrl),
          FileManager.default.fileExists(atPath: cleanPath),
          let attrs = try? FileManager.default.attributesOfItem(atPath: cleanPath),
          let sizeNum = attrs[.size] as? NSNumber else {
      completion(.failure(NSError(domain: "DvaLanUpload", code: 1, userInfo: [NSLocalizedDescriptionKey: "Tệp nguồn không tồn tại"])))
      return
    }
    let totalSize = sizeNum.int64Value
    let st = DvaLanTransferTaskState(taskId: taskId, totalBytes: totalSize)
    st.bytesDone = max(0, min(offset, totalSize))
    lock.lock()
    tasks[taskId] = st
    lock.unlock()

    var extraHeaders: [String: String] = [:]
    if let hData = headersJson.data(using: .utf8),
       let hDict = (try? JSONSerialization.jsonObject(with: hData)) as? [String: String] {
      extraHeaders = hDict
    }

    if offset <= 0 {
      var req = URLRequest(url: baseUrl, timeoutInterval: 60)
      req.httpMethod = "PUT"
      for (k, v) in extraHeaders { req.setValue(v, forHTTPHeaderField: k) }
      let cfg = URLSessionConfiguration.ephemeral
      cfg.timeoutIntervalForRequest = 45
      cfg.timeoutIntervalForResource = 3600
      let delegate = DvaLanUploadDelegate(state: st, baseOffset: 0) { [weak self] err in
        self?.lock.lock()
        if let err {
          st.state = st.cancelled ? "cancelled" : "failed"
          st.error = err.localizedDescription
        } else {
          st.state = "completed"
          st.bytesDone = totalSize
        }
        st.activeTask = nil
        self?.lock.unlock()
        if let err {
          completion(.failure(err))
        } else {
          completion(.success(totalSize))
        }
      }
      let sess = URLSession(configuration: cfg, delegate: delegate, delegateQueue: nil)
      let task = sess.uploadTask(with: req, fromFile: URL(fileURLWithPath: cleanPath))
      st.activeTask = task
      task.resume()
      sess.finishTasksAndInvalidate()
      return
    }

    // Resume from offset > 0 in 8MB slices so memory stays flat
    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      guard let fh = FileHandle(forReadingAtPath: cleanPath) else {
        completion(.failure(NSError(domain: "DvaLanUpload", code: 2, userInfo: [NSLocalizedDescriptionKey: "Không thể đọc tệp"])))
        return
      }
      defer { try? fh.close() }
      do {
        var curOffset = min(offset, totalSize)
        try fh.seek(toOffset: UInt64(curOffset))
        let sliceSize = 8 * 1024 * 1024
        while curOffset < totalSize {
          if st.cancelled {
            throw NSError(domain: "DvaLanUpload", code: 3, userInfo: [NSLocalizedDescriptionKey: "Đã hủy"])
          }
          guard let chunk = try fh.read(upToCount: sliceSize), !chunk.isEmpty else {
            break
          }
          let sep = targetUrl.contains("?") ? "&" : "?"
          let sliceUrlStr = "\\(targetUrl)\\(sep)offset=\\(curOffset)"
          guard let sliceUrl = URL(string: sliceUrlStr) else {
            throw NSError(domain: "DvaLanUpload", code: 4, userInfo: [NSLocalizedDescriptionKey: "URL không hợp lệ"])
          }
          var req = URLRequest(url: sliceUrl, timeoutInterval: 60)
          req.httpMethod = "PUT"
          for (k, v) in extraHeaders { req.setValue(v, forHTTPHeaderField: k) }

          let sem = DispatchSemaphore(value: 0)
          var sliceErr: Error? = nil
          let cfg = URLSessionConfiguration.ephemeral
          let delegate = DvaLanUploadDelegate(state: st, baseOffset: curOffset) { err in
            sliceErr = err
            sem.signal()
          }
          let sess = URLSession(configuration: cfg, delegate: delegate, delegateQueue: nil)
          let task = sess.uploadTask(with: req, from: chunk)
          st.activeTask = task
          task.resume()
          sess.finishTasksAndInvalidate()
          sem.wait()
          if let err = sliceErr {
            throw err
          }
          curOffset += Int64(chunk.count)
          st.bytesDone = curOffset
        }
        self?.lock.lock()
        st.state = "completed"
        st.activeTask = nil
        self?.lock.unlock()
        completion(.success(totalSize))
      } catch {
        self?.lock.lock()
        st.state = st.cancelled ? "cancelled" : "failed"
        st.error = error.localizedDescription
        st.activeTask = nil
        self?.lock.unlock()
        completion(.failure(error))
      }
    }
  }
}

private final class DvaLanSyncCoordinator: @unchecked Sendable {
  static let shared = DvaLanSyncCoordinator()
  let httpServer = DvaLanHttpServer()
  let discovery = DvaLanDiscoveryManager()

  func start(configJson: String) -> String {
    guard let data = configJson.data(using: .utf8),
          let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
      return "{\\"ok\\":false,\\"error\\":\\"INVALID_CONFIG\\"}"
    }
    let rootPath = (obj["rootDirPath"] as? String) ?? ""
    let deviceId = (obj["deviceId"] as? String) ?? ""
    let deviceName = (obj["deviceName"] as? String) ?? "iPhone"
    let accountFp = (obj["accountFp"] as? String) ?? ""
    let lanSyncKey = (obj["lanSyncKey"] as? String) ?? ""
    let prefPort = UInt16((obj["preferredPort"] as? Int) ?? 45922)

    httpServer.configure(rootPath: rootPath, deviceId: deviceId, deviceName: deviceName, accountFp: accountFp, lanSyncKey: lanSyncKey)
    let port = httpServer.start(preferredPort: prefPort)
    if port > 0 && !accountFp.isEmpty {
      discovery.start(deviceId: deviceId, deviceName: deviceName, accountFp: accountFp, httpPort: port) { [weak self] in
        return self?.httpServer.getCounts() ?? (0, 0)
      }
    }
    let res: [String: Any] = [
      "ok": port > 0,
      "httpPort": Int(port),
      "ips": dvaLanLocalWifiIps()
    ]
    if let rData = try? JSONSerialization.data(withJSONObject: res),
       let rStr = String(data: rData, encoding: .utf8) {
      return rStr
    }
    return "{\\"ok\\":false}"
  }

  func stop() {
    discovery.stop()
    httpServer.stop()
  }
}

public final class ExpoFetchModule: Module {
  private var dvaProxySpec: DvaProxySpec?
  private var dvaActiveRelay: DvaLocalProxyRelay?
  private var dvaMediaServer: DvaLocalMediaServer?
  private var dvaSessionInitialized = false
  private lazy var urlSession = createURLSession()`
  );

  updated = updated.replace(
    onDestroyTarget,
    `    OnCreate {
#if os(iOS) && canImport(UserNotifications) && canImport(UIKit)
      DvaNotificationCenter.shared.ensureInitialized()
#endif
    }

    OnDestroy {
      DvaLanSyncCoordinator.shared.stop()
      DvaBackgroundDownloadGuard.shared.setVideoPlaybackActive(false)
      DvaBackgroundDownloadGuard.shared.setActive(false)
      dvaActiveRelay?.stop()
      dvaActiveRelay = nil
      dvaMediaServer?.stop()
      dvaMediaServer = nil
      dvaProxySpec = nil
      dvaSetSharedProxySpec(nil)
      if dvaSessionInitialized {
        urlSession.invalidateAndCancel()
      }
      dvaApplyWebKitProxy(nil) {}
    }

    AsyncFunction("dvaStartOfflineMediaServer") { (rootDirPath: String) -> Int in
      var cleanPath = rootDirPath.trimmingCharacters(in: .whitespacesAndNewlines)
      if cleanPath.hasPrefix("file://"), let fileUrl = URL(string: cleanPath) {
        cleanPath = fileUrl.path
      }
      if cleanPath.hasSuffix("/") && cleanPath.count > 1 {
        cleanPath = String(cleanPath.dropLast())
      }
      guard !cleanPath.isEmpty else {
        return 0
      }
      let stdPath = URL(fileURLWithPath: cleanPath).standardizedFileURL.path
      if let existing = self.dvaMediaServer, existing.rootDirPath == stdPath {
        if existing.ensureListening(forceRebind: false) {
          return Int(existing.localPort)
        }
      }
      let prevPort = self.dvaMediaServer?.localPort ?? 0
      self.dvaMediaServer?.stop()
      self.dvaMediaServer = nil
      guard let server = DvaLocalMediaServer(rootPath: stdPath, preferredPort: prevPort) else {
        return 0
      }
      self.dvaMediaServer = server
      return Int(server.localPort)
    }.runOnQueue(fetchRequestQueue)

    AsyncFunction("dvaRestartOfflineMediaServer") { (rootDirPath: String) -> Int in
      var cleanPath = rootDirPath.trimmingCharacters(in: .whitespacesAndNewlines)
      if cleanPath.hasPrefix("file://"), let fileUrl = URL(string: cleanPath) {
        cleanPath = fileUrl.path
      }
      if cleanPath.hasSuffix("/") && cleanPath.count > 1 {
        cleanPath = String(cleanPath.dropLast())
      }
      guard !cleanPath.isEmpty else {
        return 0
      }
      let stdPath = URL(fileURLWithPath: cleanPath).standardizedFileURL.path
      if let existing = self.dvaMediaServer, existing.rootDirPath == stdPath {
        if existing.ensureListening(forceRebind: false) {
          return Int(existing.localPort)
        }
      }
      let prevPort = self.dvaMediaServer?.localPort ?? 0
      self.dvaMediaServer?.stop()
      self.dvaMediaServer = nil
      guard let server = DvaLocalMediaServer(rootPath: stdPath, preferredPort: prevPort) else {
        return 0
      }
      self.dvaMediaServer = server
      return Int(server.localPort)
    }.runOnQueue(fetchRequestQueue)

    AsyncFunction("dvaGetOfflineMediaServerPort") { () -> Int in
      self.dvaActiveRelay?.ensureListening()
      guard let existing = self.dvaMediaServer else {
        return 0
      }
      if existing.ensureListening(forceRebind: false) {
        return Int(existing.localPort)
      }
      return 0
    }.runOnQueue(fetchRequestQueue)

    AsyncFunction("dvaStopOfflineMediaServer") { () -> Bool in
      self.dvaMediaServer?.stop()
      self.dvaMediaServer = nil
      return true
    }.runOnQueue(fetchRequestQueue)

    Function("dvaHasPipSubtitleProxy") { () -> Bool in
      return true
    }

    Function("dvaHasMp4CodecProxy") { () -> Bool in
      return true
    }

    Function("dvaSetPipSubtitleCues") { (json: String) -> Bool in
      dvaSetServerPipCues(json: json)
      return true
    }

    Function("dvaSetPipSubtitleCuesForUrl") { (url: String, json: String) -> Bool in
      dvaSetServerPipCuesForUrl(url: url, json: json)
      return true
    }

    Function("dvaClearPipSubtitleCaches") { () -> Int in
      return dvaPurgePipSubtitleCaches()
    }

    AsyncFunction("dvaClearNativeCaches") { (promise: Promise) in
      dvaPurgeAllNativeCaches { freedBytes in
        promise.resolve(freedBytes)
      }
    }

    Function("dvaGetSigningInfo") { () -> String in
      return dvaBuildSigningInfoJson()
    }

    Function("dvaSetBackgroundDownloadActive") { (active: Bool) -> Bool in
      DvaBackgroundDownloadGuard.shared.setActive(active)
      return true
    }

    Function("dvaSetBackgroundDownloadChannelActive") { (channel: String, active: Bool) -> Bool in
      DvaBackgroundDownloadGuard.shared.setChannelActive(channel, active)
      return true
    }

    Function("dvaSetVideoPlaybackActive") { (active: Bool) -> Bool in
      DvaBackgroundDownloadGuard.shared.setVideoPlaybackActive(active)
      return true
    }

    Function("dvaIsBackgroundDownloadActive") { () -> Bool in
      return DvaBackgroundDownloadGuard.shared.isActive
    }

    AsyncFunction("dvaMergeFiles") { (chunkPaths: [String], destPath: String, deleteChunks: Bool, promise: Promise) in
      DispatchQueue.global(qos: .utility).async {
        let normalizePath: (String) -> String = { raw in
          let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
          if trimmed.hasPrefix("file://"), let u = URL(string: trimmed) {
            return u.path
          }
          return trimmed
        }
        let cleanDest = normalizePath(destPath)
        let cleanChunks = chunkPaths.map(normalizePath).filter { !$0.isEmpty }
        guard !cleanDest.isEmpty, !cleanChunks.isEmpty else {
          promise.reject("E_MERGE_ARGS", "Thiếu đường dẫn tệp mảnh hoặc tệp đích.")
          return
        }
        let fm = FileManager.default
        let destUrl = URL(fileURLWithPath: cleanDest)
        let parentDir = destUrl.deletingLastPathComponent().path
        let tempPath = cleanDest + ".merging"
        do {
          try fm.createDirectory(atPath: parentDir, withIntermediateDirectories: true, attributes: nil)
          if fm.fileExists(atPath: tempPath) {
            try fm.removeItem(atPath: tempPath)
          }
          guard fm.createFile(atPath: tempPath, contents: nil, attributes: nil),
                let outHandle = FileHandle(forWritingAtPath: tempPath) else {
            promise.reject("E_MERGE_OPEN", "Không thể tạo tệp tạm để ghép phim.")
            return
          }
          var totalWritten: Int64 = 0
          var mergeError: Error? = nil
          do {
            for partPath in cleanChunks {
              guard fm.fileExists(atPath: partPath),
                    let inHandle = FileHandle(forReadingAtPath: partPath) else {
                throw NSError(domain: "DvaMerge", code: 1, userInfo: [NSLocalizedDescriptionKey: "Thiếu mảnh tệp: " + partPath])
              }
              defer { try? inHandle.close() }
              while true {
                var stopLoop = false
                try autoreleasepool {
                  if let buf = try inHandle.read(upToCount: 524288), !buf.isEmpty {
                    try outHandle.write(contentsOf: buf)
                    totalWritten += Int64(buf.count)
                  } else {
                    stopLoop = true
                  }
                }
                if stopLoop {
                  break
                }
              }
            }
            try outHandle.synchronize()
            try outHandle.close()
          } catch {
            mergeError = error
            try? outHandle.close()
          }
          if let err = mergeError {
            try? fm.removeItem(atPath: tempPath)
            promise.reject("E_MERGE_WRITE", err.localizedDescription)
            return
          }
          guard totalWritten > 0 else {
            try? fm.removeItem(atPath: tempPath)
            promise.reject("E_MERGE_EMPTY", "Dữ liệu ghép trống.")
            return
          }
          if fm.fileExists(atPath: cleanDest) {
            try fm.removeItem(atPath: cleanDest)
          }
          try fm.moveItem(atPath: tempPath, toPath: cleanDest)
          if deleteChunks {
            for partPath in cleanChunks {
              try? fm.removeItem(atPath: partPath)
            }
          }
          promise.resolve(Double(totalWritten))
        } catch {
          try? fm.removeItem(atPath: tempPath)
          promise.reject("E_MERGE_FAIL", error.localizedDescription)
        }
      }
    }

    Function("dvaGetNetworkInfo") { () -> String in
      return DvaNetworkPathMonitor.shared.getInfoJson()
    }

    AsyncFunction("dvaOpenAuthSession") { (urlStr: String, callbackScheme: String, promise: Promise) in
#if os(iOS) && canImport(AuthenticationServices) && canImport(UIKit)
      guard let url = URL(string: urlStr.trimmingCharacters(in: .whitespacesAndNewlines)) else {
        promise.reject("E_AUTH_URL", "Liên kết xác thực không hợp lệ.")
        return
      }
      let scheme = callbackScheme.trimmingCharacters(in: .whitespacesAndNewlines)
      DvaWebAuthSessionManager.shared.open(
        url: url,
        callbackScheme: scheme.isEmpty ? "dvaplay" : scheme,
        promise: promise
      )
#else
      promise.reject("E_AUTH_UNSUPPORTED", "Thiết bị chưa hỗ trợ phiên xác thực.")
#endif
    }

    AsyncFunction("dvaRequestNotificationPermission") { (promise: Promise) in
#if os(iOS) && canImport(UserNotifications) && canImport(UIKit)
      DvaNotificationCenter.shared.requestPermission { status in
        promise.resolve(status)
      }
#else
      promise.resolve("unsupported")
#endif
    }

    AsyncFunction("dvaGetNotificationPermission") { (promise: Promise) in
#if os(iOS) && canImport(UserNotifications) && canImport(UIKit)
      DvaNotificationCenter.shared.getPermissionStatus { status in
        promise.resolve(status)
      }
#else
      promise.resolve("unsupported")
#endif
    }

    Function("dvaPostLocalNotification") { (payloadJson: String) -> Bool in
#if os(iOS) && canImport(UserNotifications) && canImport(UIKit)
      return DvaNotificationCenter.shared.postFromJson(payloadJson)
#else
      return false
#endif
    }

    Function("dvaConfigureMovieNotifications") { (enabled: Bool, apiUrl: String, lastId: Int) -> Bool in
#if os(iOS) && canImport(UserNotifications) && canImport(UIKit)
      return DvaNotificationCenter.shared.configureMovieNotifications(enabled: enabled, apiUrl: apiUrl, lastId: lastId)
#else
      return false
#endif
    }

    Function("dvaGetMovieNotificationLastId") { () -> Int in
#if os(iOS) && canImport(UserNotifications) && canImport(UIKit)
      return DvaNotificationCenter.shared.getMovieNotificationLastId()
#else
      return 0
#endif
    }

    Function("dvaConsumePendingNotificationTap") { () -> String in
#if os(iOS) && canImport(UserNotifications) && canImport(UIKit)
      return DvaNotificationCenter.shared.consumePendingTapJson()
#else
      return ""
#endif
    }

    Function("dvaOpenAppNotificationSettings") { () -> Bool in
#if os(iOS) && canImport(UserNotifications) && canImport(UIKit)
      return DvaNotificationCenter.shared.openAppSettings()
#else
      return false
#endif
    }

    Function("dvaScheduleUpdateReminder") { (enabled: Bool, versionName: String, body: String, url: String) -> Bool in
#if os(iOS) && canImport(UserNotifications) && canImport(UIKit)
      return DvaNotificationCenter.shared.scheduleUpdateReminder(enabled: enabled, versionName: versionName, body: body, url: url)
#else
      return false
#endif
    }

    Function("dvaSyncSmartReminders") { (payloadJson: String) -> Bool in
#if os(iOS) && canImport(UserNotifications) && canImport(UIKit)
      return DvaNotificationCenter.shared.syncSmartReminders(payloadJson)
#else
      return false
#endif
    }

    Function("dvaIsProxySupported") { () -> Bool in
#if canImport(Network)
      if #available(iOS 17.0, macOS 14.0, tvOS 17.0, *) {
        return true
      }
#endif
      return false
    }

    AsyncFunction("dvaSetProxy") { (host: String, port: Int, username: String, password: String, promise: Promise) in
      let cleanHost = host.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !cleanHost.isEmpty, port >= 1, port <= 65535, let portU16 = UInt16(exactly: port) else {
        promise.reject("E_PROXY_INVALID", "Địa chỉ IP / Host hoặc Cổng proxy không hợp lệ.")
        return
      }
#if canImport(Network)
      if #available(iOS 17.0, macOS 14.0, tvOS 17.0, *) {
        let upstreamSpec = DvaProxySpec(host: cleanHost, port: portU16, username: username, password: password)
        self.dvaActiveRelay?.stop()
        self.dvaActiveRelay = nil
        guard let relay = DvaLocalProxyRelay(upstreamSpec: upstreamSpec) else {
          promise.reject("E_PROXY_RELAY", "Không thể khởi tạo cổng chuyển tiếp Proxy nội bộ trên iPhone.")
          return
        }
        let localSpec = relay.localProxySpec
        guard dvaMakeProxyConfiguration(localSpec) != nil else {
          relay.stop()
          promise.reject("E_PROXY_CONFIG", "Không thể khởi tạo cấu hình Proxy.")
          return
        }
        self.dvaActiveRelay = relay
        self.dvaProxySpec = localSpec
        dvaSetSharedProxySpec(localSpec)
        self.dvaRebuildUrlSession()
        dvaApplyWebKitProxy(localSpec) {
          promise.resolve(true)
        }
        return
      }
#endif
      promise.reject("E_PROXY_UNSUPPORTED", "Thiết bị cần iOS 17.0 trở lên để dùng Proxy trực tiếp.")
    }.runOnQueue(fetchRequestQueue)

    AsyncFunction("dvaClearProxy") { (promise: Promise) in
      self.dvaActiveRelay?.stop()
      self.dvaActiveRelay = nil
      self.dvaProxySpec = nil
      dvaSetSharedProxySpec(nil)
      self.dvaRebuildUrlSession()
      dvaApplyWebKitProxy(nil) {
        promise.resolve(true)
      }
    }.runOnQueue(fetchRequestQueue)

    AsyncFunction("dvaTestProxy") { (host: String, port: Int, username: String, password: String, fallbackUrl: String, promise: Promise) in
      let cleanHost = host.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !cleanHost.isEmpty, port >= 1, port <= 65535, let portU16 = UInt16(exactly: port) else {
        promise.resolve(dvaEncodeProxyTestResult(
          success: false,
          latencyMs: 0,
          exitIp: nil,
          error: "Địa chỉ IP / Host hoặc Cổng proxy không hợp lệ."
        ))
        return
      }
      let upstreamSpec = DvaProxySpec(host: cleanHost, port: portU16, username: username, password: password)
      let trimmedTarget = fallbackUrl.trimmingCharacters(in: .whitespacesAndNewlines)
      let probeUrl = trimmedTarget.isEmpty ? "https://dangvietanh.com/dva_ios/api/auth.php?action=status" : trimmedTarget
      let targetHost = URL(string: probeUrl)?.host ?? "dangvietanh.com"
      let targetPort = UInt16(URL(string: probeUrl)?.port ?? 443)

      DispatchQueue.global(qos: .userInitiated).async {
        let connectRes = dvaProbeHttpConnectHandshake(
          spec: upstreamSpec,
          targetHost: targetHost,
          targetPort: targetPort,
          timeoutMs: 2500
        )
        if !connectRes.ok {
          promise.resolve(dvaEncodeProxyTestResult(
            success: false,
            latencyMs: connectRes.latencyMs,
            webLatencyMs: nil,
            exitIp: nil,
            error: connectRes.error
          ))
          return
        }

        guard let testRelay = DvaLocalProxyRelay(upstreamSpec: upstreamSpec) else {
          promise.resolve(dvaEncodeProxyTestResult(
            success: false,
            latencyMs: connectRes.latencyMs,
            webLatencyMs: nil,
            exitIp: nil,
            error: "Không thể khởi tạo kênh kiểm tra Proxy nội bộ."
          ))
          return
        }

        dvaRunProxyProbe(
          relay: testRelay,
          urls: [probeUrl],
          index: 0,
          connectLatencyMs: connectRes.latencyMs
        ) { resultJson in
          promise.resolve(resultJson)
        }
      }
    }.runOnQueue(fetchRequestQueue)

    Function("dvaLanSignRequest") { (key: String, message: String) -> String in
      return dvaLanHmacSha256Hex(key: key, message: message)
    }

    Function("dvaLanStart") { (configJson: String) -> String in
      return DvaLanSyncCoordinator.shared.start(configJson: configJson)
    }

    Function("dvaLanStop") { () -> Bool in
      DvaLanSyncCoordinator.shared.stop()
      return true
    }

    Function("dvaLanTriggerBroadcast") { () -> Bool in
      DvaLanSyncCoordinator.shared.discovery.sendUdpDiscovery(wantReply: true)
      return true
    }

    Function("dvaLanGetPeers") { () -> String in
      return DvaLanSyncCoordinator.shared.discovery.getPeersJson()
    }

    Function("dvaLanGetLocalIps") { () -> String in
      let ips = dvaLanLocalWifiIps()
      if let data = try? JSONSerialization.data(withJSONObject: ips),
         let str = String(data: data, encoding: .utf8) {
        return str
      }
      return "[]"
    }

    Function("dvaLanUpdateCatalog") { (catalogJson: String) -> Bool in
      DvaLanSyncCoordinator.shared.httpServer.updateCatalog(catalogJson)
      return true
    }

    Function("dvaLanConsumePendingTriggers") { () -> String in
      return DvaLanSyncCoordinator.shared.httpServer.consumePendingTriggersJson()
    }

    AsyncFunction("dvaLanUploadFile") { (filePath: String, targetUrl: String, headersJson: String, offset: Double, taskId: String, promise: Promise) in
      DvaLanTransferEngine.shared.uploadFile(
        filePath: filePath,
        targetUrl: targetUrl,
        headersJson: headersJson,
        offset: Int64(max(0, offset)),
        taskId: taskId
      ) { result in
        switch result {
        case .success(let bytes):
          promise.resolve(Double(bytes))
        case .failure(let err):
          promise.reject("E_LAN_UPLOAD", err.localizedDescription)
        }
      }
    }

    AsyncFunction("dvaLanDownloadFile") { (sourceUrl: String, destPath: String, headersJson: String, resumeOffset: Double, taskId: String, promise: Promise) in
      DvaLanTransferEngine.shared.downloadFile(
        sourceUrl: sourceUrl,
        destPath: destPath,
        headersJson: headersJson,
        resumeOffset: Int64(max(0, resumeOffset)),
        taskId: taskId
      ) { result in
        switch result {
        case .success(let bytes):
          promise.resolve(Double(bytes))
        case .failure(let err):
          promise.reject("E_LAN_DOWNLOAD", err.localizedDescription)
        }
      }
    }

    Function("dvaLanGetTransferProgress") { (taskId: String) -> String in
      return DvaLanTransferEngine.shared.getProgressJson(taskId: taskId)
    }

    Function("dvaLanCancelTransfer") { (taskId: String) -> Bool in
      return DvaLanTransferEngine.shared.cancel(taskId: taskId)
    }`
  );

  updated = updated.replace(
    createSessionTarget,
    `  private func createURLSession() -> URLSession {
    dvaSessionInitialized = true
    let config: URLSessionConfiguration`
  );

  updated = updated.replace(
    createReturnTarget,
    `#if canImport(Network)
    if #available(iOS 17.0, macOS 14.0, tvOS 17.0, *) {
      if let spec = dvaProxySpec, let proxyConfig = dvaMakeProxyConfiguration(spec) {
        config.proxyConfigurations = [proxyConfig]
      } else {
        config.proxyConfigurations = []
      }
    }
#endif
    return URLSession(configuration: config, delegate: urlSessionDelegate, delegateQueue: nil)
  }

  private func dvaRebuildUrlSession() {
    if dvaSessionInitialized {
      let oldSession = urlSession
      oldSession.finishTasksAndInvalidate()
    }
    urlSession = createURLSession()
  }`
  );

  return updated;
}

function applyRncWebViewPatch(sourceText) {
  const normalized = String(sourceText || '').replace(/\r\n/g, '\n');
  if (normalized.includes(OBJC_PATCH_MARKER)) {
    return normalized;
  }

  const dataStoreTarget = `  if (_incognito) {
    wkWebViewConfig.websiteDataStore = [WKWebsiteDataStore nonPersistentDataStore];
  } else if (_cacheEnabled) {
    wkWebViewConfig.websiteDataStore = [WKWebsiteDataStore defaultDataStore];
  }`;
  if (!normalized.includes(dataStoreTarget)) {
    throw new Error('Could not find websiteDataStore anchor in RNCWebViewImpl.m');
  }

  return normalized.replace(
    dataStoreTarget,
    `${dataStoreTarget}
  // ${OBJC_PATCH_MARKER}
#if TARGET_OS_IOS && defined(__IPHONE_OS_VERSION_MAX_ALLOWED) && __IPHONE_OS_VERSION_MAX_ALLOWED >= 170000
  if (@available(iOS 17.0, *)) {
    WKWebsiteDataStore *dvaDefaultStore = [WKWebsiteDataStore defaultDataStore];
    if (dvaDefaultStore.proxyConfigurations.count > 0 &&
        wkWebViewConfig.websiteDataStore != nil &&
        wkWebViewConfig.websiteDataStore != dvaDefaultStore) {
      wkWebViewConfig.websiteDataStore.proxyConfigurations = dvaDefaultStore.proxyConfigurations;
    }
  }
#endif`
  );
}

function applyExpoVideoModulePatch(sourceText) {
  const normalized = String(sourceText || '').replace(/\r\n/g, '\n');
  if (normalized.includes(VIDEO_MODULE_PATCH_MARKER)) {
    return normalized;
  }

  const eventsTarget = `      Events(
        "onPictureInPictureStart",
        "onPictureInPictureStop",
        "onFullscreenEnter",
        "onFullscreenExit",
        "onFirstFrameRender"
      )`;
  if (!normalized.includes(eventsTarget)) {
    throw new Error('Could not find Events anchor in VideoModule.swift');
  }

  const pipPropTarget = `      Prop("startsPictureInPictureAutomatically") { (view, startsPictureInPictureAutomatically: Bool?) in
        #if !os(tvOS)
        view.startPictureInPictureAutomatically = startsPictureInPictureAutomatically ?? false
        #endif
      }`;
  if (!normalized.includes(pipPropTarget)) {
    throw new Error('Could not find startsPictureInPictureAutomatically Prop anchor in VideoModule.swift');
  }

  const replayTarget = `      Function("replay") { player in
        player.seeker.seek(to: CMTime.zero)
        player.ref.play()
      }`;
  if (!normalized.includes(replayTarget)) {
    throw new Error('Could not find replay Function anchor in VideoModule.swift');
  }

  let updated = normalized.replace(
    eventsTarget,
    `      Events(
        "onPictureInPictureWillStart",
        "onPictureInPictureStart",
        "onPictureInPictureWillStop",
        "onPictureInPictureStop",
        "onPictureInPictureRestore",
        "onFullscreenEnter",
        "onFullscreenExit",
        "onFirstFrameRender"
      )`
  );

  updated = updated.replace(
    replayTarget,
    `${replayTarget}

      Function("setDvaFaceTracking") { (player: VideoPlayer, enabled: Bool) in
        #if !os(tvOS) && canImport(Vision)
        let avPlayer = player.ref
        if Thread.isMainThread {
          DvaFaceGimbalTracker.shared.configure(player: avPlayer, enabled: enabled)
        } else {
          DispatchQueue.main.async {
            DvaFaceGimbalTracker.shared.configure(player: avPlayer, enabled: enabled)
          }
        }
        #endif
      }

      Function("setDvaSubtitleSpeaking") { (player: VideoPlayer, speaking: Bool) in
        #if !os(tvOS) && canImport(Vision)
        _ = player
        DvaFaceGimbalTracker.shared.setSubtitleSpeaking(speaking)
        #endif
      }

      Function("getDvaFaceTrackState") { (player: VideoPlayer) -> [String: Any] in
        #if !os(tvOS) && canImport(Vision)
        _ = player
        return DvaFaceGimbalTracker.shared.snapshotState()
        #else
        return ["x": 0.5, "mode": "none", "count": 0, "seq": 0, "ts": 0.0, "stage": "unsupported", "aspect": 0.0, "transition": "follow"]
        #endif
      }

      Function("setDvaAudioConfig") { (player: VideoPlayer, configJson: String) in
        #if !os(tvOS)
        if Thread.isMainThread {
          player.setDvaAudioConfig(configJson)
        } else {
          DispatchQueue.main.async {
            player.setDvaAudioConfig(configJson)
          }
        }
        #endif
      }

      Function("stopDvaAudioEngine") { (player: VideoPlayer) in
        #if !os(tvOS)
        if Thread.isMainThread {
          player.stopDvaAudioEngine()
        } else {
          DispatchQueue.main.async {
            player.stopDvaAudioEngine()
          }
        }
        #endif
      }

      Function("getDvaAudioState") { (player: VideoPlayer) -> [String: Any] in
        #if !os(tvOS)
        return player.getDvaAudioState()
        #else
        return ["active": false, "engineMode": "bypass", "route": "speaker", "aiScene": "balanced", "aiActiveModes": [String](), "gainBoostDb": 0.0]
        #endif
      }

      Function("isDvaPlayerFailed") { (player: VideoPlayer) -> Bool in
        return player.ref.status == .failed
      }`
  );

  return updated.replace(
    pipPropTarget,
    `${pipPropTarget}

      // ${VIDEO_MODULE_PATCH_MARKER}
      Prop("pipMinimized") { (view, minimized: Bool?) in
        #if !os(tvOS)
        view.dvaSetPipMinimized(minimized ?? false)
        #endif
      }

      Prop("contrastEnhance") { (view, enabled: Bool?) in
        #if !os(tvOS)
        view.contrastEnhance = enabled ?? false
        #endif
      }

      Prop("contrastPreset") { (view, preset: String?) in
        #if !os(tvOS)
        view.contrastPreset = preset ?? ""
        #endif
      }

      Prop("contrastPrewarm") { (view, prewarm: Bool?) in
        #if !os(tvOS)
        view.contrastPrewarm = prewarm ?? false
        #endif
      }

      Prop("contrastLowFps") { (view, lowFps: Bool?) in
        #if !os(tvOS)
        view.contrastLowFps = lowFps ?? false
        #endif
      }

      Prop("pipSubLang") { (view, lang: String?) in
        #if !os(tvOS)
        view.pipSubLang = lang ?? "vi"
        #endif
      }

      Prop("pipSubCuesJson") { (view, json: String?) in
        #if !os(tvOS)
        view.pipSubCuesJson = json ?? ""
        #endif
      }`
  );
}

function applyExpoVideoViewPatch(sourceText) {
  const normalized = String(sourceText || '').replace(/\r\n/g, '\n');
  if (normalized.includes(VIDEO_VIEW_PATCH_MARKER)) {
    return normalized;
  }

  const importTarget = 'import AVKit\nimport ExpoModulesCore';
  if (!normalized.includes(importTarget)) {
    throw new Error('Could not find import anchor in VideoView.swift');
  }

  const eventsTarget = `  let onPictureInPictureStart = EventDispatcher()
  let onPictureInPictureStop = EventDispatcher()`;
  if (!normalized.includes(eventsTarget)) {
    throw new Error('Could not find EventDispatcher anchor in VideoView.swift');
  }

  const playerPropTarget = `  weak var player: VideoPlayer? {
    didSet {
      if playerViewControllerWrapper.setPlayer(player) {
        removeFirstFrameObserver()
        addFirstFrameObserver()
      }
    }
  }`;
  if (!normalized.includes(playerPropTarget)) {
    throw new Error('Could not find player didSet anchor in VideoView.swift');
  }

  const boundsTarget = `  public override var bounds: CGRect {
    didSet {
      playerViewControllerWrapper.view.frame = bounds
      playerViewControllerWrapper.layoutControllerView()
    }
  }`;
  if (!normalized.includes(boundsTarget)) {
    throw new Error('Could not find bounds anchor in VideoView.swift');
  }

  const initAddSubviewTarget = `    addFirstFrameObserver()
    addSubview(playerViewControllerWrapper.view)`;
  if (!normalized.includes(initAddSubviewTarget)) {
    throw new Error('Could not find addSubview anchor in VideoView.swift');
  }

  const deinitTarget = `  deinit {
    VideoManager.shared.unregister(videoView: self)
    removeFirstFrameObserver()
  }`;
  if (!normalized.includes(deinitTarget)) {
    throw new Error('Could not find deinit anchor in VideoView.swift');
  }

  const pipDelegateTarget = `  public func playerViewControllerDidStartPictureInPicture(_ playerViewController: AVPlayerViewController) {
    onPictureInPictureStart()
  }

  public func playerViewControllerDidStopPictureInPicture(_ playerViewController: AVPlayerViewController) {
    onPictureInPictureStop()
  }`;
  if (!normalized.includes(pipDelegateTarget)) {
    throw new Error('Could not find PiP delegate anchor in VideoView.swift');
  }

  const didMoveToWindowTarget = `  public override func didMoveToWindow() {
    // TV is doing a normal view controller present, so we should not execute
    // this code
    #if !os(tvOS)
    playerViewController.beginAppearanceTransition(self.window != nil, animated: true)
    playerViewController.endAppearanceTransition()
    #endif
  }`;
  if (!normalized.includes(didMoveToWindowTarget)) {
    throw new Error('Could not find didMoveToWindow anchor in VideoView.swift');
  }

  const startPipTarget = `  func startPictureInPicture() throws {
    try playerViewController.startPictureInPicture()
  }`;
  if (!normalized.includes(startPipTarget)) {
    throw new Error('Could not find startPictureInPicture anchor in VideoView.swift');
  }

  let updated = normalized.replace(
    importTarget,
    `// ${VIDEO_VIEW_PATCH_MARKER}
import AVFoundation
import AVKit
import CoreImage
import CoreMedia
import CoreText
import ExpoModulesCore
import UIKit
#if !os(tvOS) && canImport(Metal)
import Metal
import QuartzCore
#endif
#if !os(tvOS) && canImport(Vision)
import Vision
#endif`
  );

  updated = updated.replace(
    'public final class VideoView: ExpoView, AVPlayerViewControllerDelegate {',
    `#if !os(tvOS)
private final class DvaSendableBox<T>: @unchecked Sendable {
  let value: T
  init(_ value: T) {
    self.value = value
  }
}
#endif

#if !os(tvOS) && canImport(Vision)

internal final class DvaFaceGimbalTracker: NSObject, @unchecked Sendable {
  static let shared = DvaFaceGimbalTracker()

  private let visionQueue = DispatchQueue(label: "com.dangvietanh.dvaplay.facegimbal", qos: .utility)
  private let stateLock = NSLock()
  private var sampleTimer: Timer?
  private struct DvaLipTrack {
    var midX: Double
    var midY: Double
    var lastMar: Double
    var energy: Double
    var framesSeen: Int
    var speakingFrames: Int
    var lastSeen: CFTimeInterval
  }

  private var videoOutput: AVPlayerItemVideoOutput?
  private var imageGenerator: AVAssetImageGenerator?
  private var lastGeneratorSampleTime: CFTimeInterval = 0
  private weak var observedPlayer: AVPlayer?
  private weak var attachedItem: AVPlayerItem?
  private var currentItemObserver: NSKeyValueObservation?
  private var isAnalyzing: Bool = false
  private var smoothedX: Double = 0.5
  private var hasFaceLock: Bool = false
  private var lockedAnchorX: Double = 0.5
  private var lockedMode: String = "none"
  private var lockSwitchTime: CFTimeInterval = 0
  private var challengerX: Double = 0.5
  private var challengerCount: Int = 0
  private var missingLockFrames: Int = 0
  private var lastEmittedX: Double = 0.5
  private var lastEmitTime: CFTimeInterval = 0
  private var lipTracks: [DvaLipTrack] = []

  // Thread-safe snapshot for direct JSI polling from JS
  private var snapX: Double = 0.5
  private var snapMode: String = "none"
  private var snapCount: Int = 0
  private var snapSeq: Int = 0
  private var snapTs: Double = 0
  private var snapStage: String = "idle"
  private var snapAspect: Double = 0.0
  private var snapTransition: String = "follow"

  var isSubtitleActive: Bool = false
  private var isAppActive: Bool = true

  override init() {
    super.init()
    let nc = NotificationCenter.default
    nc.addObserver(
      self,
      selector: #selector(handleAppWillSuspend),
      name: UIApplication.willResignActiveNotification,
      object: nil
    )
    nc.addObserver(
      self,
      selector: #selector(handleAppWillSuspend),
      name: UIApplication.didEnterBackgroundNotification,
      object: nil
    )
    nc.addObserver(
      self,
      selector: #selector(handleAppDidBecomeActive),
      name: UIApplication.didBecomeActiveNotification,
      object: nil
    )
  }

  @objc private func handleAppWillSuspend() {
    if Thread.isMainThread {
      isAppActive = false
      updateState()
    } else {
      DispatchQueue.main.async { [weak self] in
        guard let self else { return }
        self.isAppActive = false
        self.updateState()
      }
    }
  }

  @objc private func handleAppDidBecomeActive() {
    if Thread.isMainThread {
      isAppActive = true
      updateState()
    } else {
      DispatchQueue.main.async { [weak self] in
        guard let self else { return }
        self.isAppActive = true
        self.updateState()
      }
    }
  }

  var isEnabled: Bool = false {
    didSet {
      if oldValue != isEnabled {
        updateState()
      }
    }
  }

  func setSubtitleSpeaking(_ speaking: Bool) {
    stateLock.lock()
    self.isSubtitleActive = speaking
    stateLock.unlock()
  }

  func configure(player: AVPlayer?, enabled: Bool) {
    if enabled {
      setAVPlayer(player)
      stateLock.lock()
      if snapStage == "idle" {
        snapStage = "scanning"
      }
      stateLock.unlock()
      self.isEnabled = true
    } else {
      if player == nil || observedPlayer === player {
        self.isEnabled = false
        resetLockState()
        stateLock.lock()
        snapStage = "idle"
        stateLock.unlock()
      }
    }
  }

  func snapshotState() -> [String: Any] {
    stateLock.lock()
    let dict: [String: Any] = [
      "x": snapX,
      "mode": snapMode,
      "count": snapCount,
      "seq": snapSeq,
      "ts": snapTs,
      "stage": snapStage,
      "aspect": snapAspect,
      "transition": snapTransition
    ]
    stateLock.unlock()
    return dict
  }

  private func publishTrack(x: Double, count: Int, mode: String, aspect: Double, transition: String) {
    let ts = Date().timeIntervalSince1970
    stateLock.lock()
    snapX = x
    snapMode = mode
    snapCount = count
    snapSeq += 1
    snapTs = ts
    snapStage = "locked"
    snapTransition = transition
    if aspect > 0.2 {
      snapAspect = aspect
    }
    stateLock.unlock()
  }

  private func resetLockState() {
    hasFaceLock = false
    smoothedX = 0.5
    lockedAnchorX = 0.5
    lockedMode = "none"
    lockSwitchTime = 0
    challengerX = 0.5
    challengerCount = 0
    missingLockFrames = 0
  }

  private func resetLipTracks() {
    visionQueue.async { [weak self] in
      self?.lipTracks.removeAll()
    }
  }

  private static func computeMouthAspectRatio(for face: VNFaceObservation) -> Double? {
    let pts: [CGPoint]
    if let inner = face.landmarks?.innerLips?.normalizedPoints, inner.count >= 4 {
      pts = inner
    } else if let outer = face.landmarks?.outerLips?.normalizedPoints, outer.count >= 4 {
      pts = outer
    } else {
      return nil
    }
    var minX = Double.greatestFiniteMagnitude
    var maxX = -Double.greatestFiniteMagnitude
    var minY = Double.greatestFiniteMagnitude
    var maxY = -Double.greatestFiniteMagnitude
    for p in pts {
      let px = Double(p.x)
      let py = Double(p.y)
      if px < minX { minX = px }
      if px > maxX { maxX = px }
      if py < minY { minY = py }
      if py > maxY { maxY = py }
    }
    let w = maxX - minX
    let h = maxY - minY
    guard w > 0.01 else { return nil }
    return h / w
  }

  func setAVPlayer(_ player: AVPlayer?) {
    if observedPlayer === player {
      attachToItem(player?.currentItem)
      return
    }
    currentItemObserver?.invalidate()
    currentItemObserver = nil
    detachOutput()
    observedPlayer = player
    resetLockState()
    resetLipTracks()
    guard let player else {
      updateState()
      return
    }
    attachToItem(player.currentItem)
    currentItemObserver = player.observe(\\.currentItem, options: [.new]) { [weak self] avPlayer, _ in
      DispatchQueue.main.async {
        self?.attachToItem(avPlayer.currentItem)
      }
    }
    updateState()
  }

  private func attachToItem(_ item: AVPlayerItem?) {
    if attachedItem === item {
      return
    }
    detachOutput()
    imageGenerator?.cancelAllCGImageGeneration()
    imageGenerator = nil
    attachedItem = item
    resetLockState()
    stateLock.lock()
    snapStage = item != nil ? "scanning" : "idle"
    stateLock.unlock()
    resetLipTracks()
    updateState()
  }

  private func ensureOutputAttached() -> AVPlayerItemVideoOutput? {
    guard isAppActive, let item = attachedItem else { return nil }
    if let existing = videoOutput {
      return existing
    }
    let attrs: [String: Any] = [
      kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA
    ]
    let output = AVPlayerItemVideoOutput(pixelBufferAttributes: attrs)
    output.suppressesPlayerRendering = false
    item.add(output)
    videoOutput = output
    return output
  }

  private func ensureImageGenerator(for item: AVPlayerItem) -> AVAssetImageGenerator {
    if let existing = imageGenerator {
      return existing
    }
    let gen = AVAssetImageGenerator(asset: item.asset)
    gen.appliesPreferredTrackTransform = true
    gen.maximumSize = CGSize(width: 480, height: 270)
    let tol = CMTime(seconds: 0.65, preferredTimescale: 600)
    gen.requestedTimeToleranceBefore = tol
    gen.requestedTimeToleranceAfter = tol
    imageGenerator = gen
    return gen
  }

  private func detachOutput() {
    if let output = videoOutput, let item = attachedItem {
      item.remove(output)
    }
    videoOutput = nil
  }

  private func updateState() {
    if isEnabled && isAppActive {
      _ = ensureOutputAttached()
      if sampleTimer == nil {
        let timer = Timer(timeInterval: 0.18, repeats: true) { [weak self] _ in
          self?.tickSample()
        }
        RunLoop.main.add(timer, forMode: .default)
        sampleTimer = timer
      }
    } else {
      sampleTimer?.invalidate()
      sampleTimer = nil
      imageGenerator?.cancelAllCGImageGeneration()
      imageGenerator = nil
      detachOutput()
    }
  }

  private func tickSample() {
    guard isEnabled, isAppActive, !isAnalyzing else { return }
    guard let player = observedPlayer else { return }
    if attachedItem !== player.currentItem {
      attachToItem(player.currentItem)
    }
    guard let item = attachedItem else { return }
    guard player.rate > 0.01,
          player.timeControlStatus == .playing,
          item.status == .readyToPlay,
          item.isPlaybackLikelyToKeepUp || !item.isPlaybackBufferEmpty else {
      return
    }

    var pixelBuffer: CVPixelBuffer? = nil
    if let output = ensureOutputAttached() {
      let hostTime = output.itemTime(forHostTime: CACurrentMediaTime())
      if hostTime.isValid {
        pixelBuffer = output.copyPixelBuffer(forItemTime: hostTime, itemTimeForDisplay: nil)
      }
      if pixelBuffer == nil {
        let currentT = item.currentTime()
        if currentT.isValid && currentT.isNumeric {
          pixelBuffer = output.copyPixelBuffer(forItemTime: currentT, itemTimeForDisplay: nil)
        }
      }
    }

    let nowMedia = CACurrentMediaTime()
    var fallbackGen: AVAssetImageGenerator? = nil
    let fallbackTime = item.currentTime()
    if pixelBuffer == nil {
      // Throttle AVAssetImageGenerator fallback to ~2.8 Hz so it stays feather-light
      guard (nowMedia - lastGeneratorSampleTime) >= 0.34,
            fallbackTime.isValid,
            fallbackTime.isNumeric,
            fallbackTime.seconds >= 0 else {
        return
      }
      lastGeneratorSampleTime = nowMedia
      fallbackGen = ensureImageGenerator(for: item)
    }

    isAnalyzing = true
    let prevX = smoothedX
    let prevAnchorX = lockedAnchorX
    let hadLock = hasFaceLock
    stateLock.lock()
    let subActive = isSubtitleActive
    stateLock.unlock()
    let bufferBox = pixelBuffer.map { DvaSendableBox($0) }
    let genBox = fallbackGen.map { DvaSendableBox($0) }

    visionQueue.async { [weak self] in
      let handler: VNImageRequestHandler
      var frameAspect: Double = 0.0
      if let buf = bufferBox?.value {
        let w = Double(CVPixelBufferGetWidth(buf))
        let h = Double(CVPixelBufferGetHeight(buf))
        if w > 0, h > 0 {
          frameAspect = w / h
        }
        handler = VNImageRequestHandler(cvPixelBuffer: buf, orientation: .up, options: [:])
      } else if let gen = genBox?.value,
                let cgImg = try? gen.copyCGImage(at: fallbackTime, actualTime: nil) {
        let w = Double(cgImg.width)
        let h = Double(cgImg.height)
        if w > 0, h > 0 {
          frameAspect = w / h
        }
        handler = VNImageRequestHandler(cgImage: cgImg, orientation: .up, options: [:])
      } else {
        DispatchQueue.main.async { [weak self] in
          self?.isAnalyzing = false
        }
        return
      }
      var bestX: Double? = nil
      var bestScoreVal: Double = 0
      var bestFramesSeen: Int = 1
      var bestIsSpeaking: Bool = false
      var lockedScoreVal: Double = 0
      var lockedStillPresent: Bool = false
      var targetCount: Int = 0
      var trackingMode: String = "none"

      // Priority 1 & 2: Active Speaker (innerLips/outerLips + subtitle) -> Clear Frontal Face
      do {
        let faceReq = VNDetectFaceRectanglesRequest()
        try handler.perform([faceReq])
        if let faces = faceReq.results, !faces.isEmpty {
          targetCount = faces.count
          var analyzedFaces: [VNFaceObservation] = faces
          let isMultiFace = faces.count >= 2

          if isMultiFace {
            do {
              let landmarkReq = VNDetectFaceLandmarksRequest()
              landmarkReq.inputFaceObservations = faces
              try handler.perform([landmarkReq])
              if let withLandmarks = landmarkReq.results, !withLandmarks.isEmpty {
                analyzedFaces = withLandmarks
              }
            } catch {
              // Keep base face rectangles if landmark extraction fails
            }
          }

          let nowTs = CACurrentMediaTime()
          if let tracker = self {
            tracker.lipTracks.removeAll { (nowTs - $0.lastSeen) > 1.8 }
          }

          var bestScore: Double = -1
          for face in analyzedFaces {
            let box = face.boundingBox
            let area = Double(box.width * box.height)
            guard area >= 0.0020 else { continue }
            let conf = Double(face.confidence)
            let midX = Double(box.midX)
            let midY = Double(box.midY)

            var lipEnergy: Double = 0
            var framesSeen: Int = 1
            var speakingFrames: Int = 0
            if let tracker = self {
              let mar = isMultiFace ? DvaFaceGimbalTracker.computeMouthAspectRatio(for: face) : nil
              var matchedIdx: Int? = nil
              var bestDist = 0.16
              for idx in 0..<tracker.lipTracks.count {
                let dx = tracker.lipTracks[idx].midX - midX
                let dy = tracker.lipTracks[idx].midY - midY
                let d = hypot(dx, dy)
                if d < bestDist {
                  bestDist = d
                  matchedIdx = idx
                }
              }
              if let idx = matchedIdx {
                var nextEnergy = tracker.lipTracks[idx].energy * 0.65
                if let curMar = mar {
                  let delta = abs(curMar - tracker.lipTracks[idx].lastMar)
                  let openness = max(0.0, curMar - 0.14) * 0.30
                  nextEnergy = tracker.lipTracks[idx].energy * 0.60 + (delta + openness) * 0.40
                  tracker.lipTracks[idx].lastMar = curMar
                }
                let nextFrames = min(999, tracker.lipTracks[idx].framesSeen + 1)
                let speakThresh = subActive ? 0.022 : 0.035
                let nextSpeaking = (mar != nil && nextEnergy > speakThresh)
                  ? min(99, tracker.lipTracks[idx].speakingFrames + 1)
                  : max(0, tracker.lipTracks[idx].speakingFrames - 1)
                tracker.lipTracks[idx].midX = midX
                tracker.lipTracks[idx].midY = midY
                tracker.lipTracks[idx].energy = nextEnergy
                tracker.lipTracks[idx].framesSeen = nextFrames
                tracker.lipTracks[idx].speakingFrames = nextSpeaking
                tracker.lipTracks[idx].lastSeen = nowTs
                lipEnergy = nextEnergy
                framesSeen = nextFrames
                speakingFrames = nextSpeaking
              } else {
                let initEnergy = mar.map { max(0.0, $0 - 0.16) * 0.22 } ?? 0.0
                tracker.lipTracks.append(DvaLipTrack(
                  midX: midX,
                  midY: midY,
                  lastMar: mar ?? 0.0,
                  energy: initEnergy,
                  framesSeen: 1,
                  speakingFrames: 0,
                  lastSeen: nowTs
                ))
                lipEnergy = initEnergy
                framesSeen = 1
                speakingFrames = 0
              }
            }

            let nearAnchor = hadLock && abs(midX - prevAnchorX) <= 0.17
            if nearAnchor && framesSeen >= 1 {
              lockedStillPresent = true
            }

            // Priority base: foreground size * confidence * center composition preference
            let centerWeight = 1.0 - min(0.24, abs(midX - 0.5) * 0.28)
            var score = area * (0.68 + 0.32 * conf) * centerWeight

            // Priority 2 boost: Direct frontal face (yaw near 0) vs side profile
            if let yawVal = face.yaw?.doubleValue {
              let absYaw = abs(yawVal)
              if absYaw <= 0.35 {
                score *= 1.32
              } else if absYaw >= 0.72 {
                score *= 0.74
              }
            }

            // Priority 1 boost: Active speaker confirmed across >= 2 frames (strongly boosted when subtitle is speaking)
            var isSpeakingNow = false
            let speakThresh = subActive ? 0.022 : 0.035
            if isMultiFace && framesSeen >= 2 && speakingFrames >= 2 && lipEnergy > speakThresh {
              let speakerBoost = subActive
                ? (1.0 + min(4.8, lipEnergy * 30.0))
                : (1.0 + min(2.2, lipEnergy * 14.0))
              score *= speakerBoost
              isSpeakingNow = true
            }

            // Edge-extra guard: penalize passers-by near extreme outer edges unless currently locked
            if analyzedFaces.count >= 2 && !nearAnchor && (midX < 0.06 || midX > 0.94) {
              score *= 0.32
            }

            // Hysteresis stability bias for locked character
            if nearAnchor {
              score *= 1.35
              if score > lockedScoreVal {
                lockedScoreVal = score
              }
            } else if hadLock && abs(midX - prevX) < 0.16 {
              score *= 1.12
            }

            if score > bestScore {
              bestScore = score
              bestX = midX
              bestScoreVal = score
              bestFramesSeen = framesSeen
              bestIsSpeaking = isSpeakingNow
              trackingMode = isSpeakingNow ? "speaker" : "face"
            }
          }
          if bestX != nil && bestIsSpeaking {
            trackingMode = "speaker"
          }
        }
      } catch {
        // Fallback to Priority 3
      }

      // Priority 3: Human upper-body / profile / back-turned person detection
      if bestX == nil {
        do {
          let humanReq = VNDetectHumanRectanglesRequest()
          if #available(iOS 15.0, *) {
            humanReq.upperBodyOnly = true
          }
          try handler.perform([humanReq])
          if let humans = humanReq.results, !humans.isEmpty {
            targetCount = humans.count
            var bestScore: Double = -1
            for human in humans {
              let box = human.boundingBox
              let area = Double(box.width * box.height)
              guard area >= 0.008 else { continue }
              let conf = Double(human.confidence)
              let midX = Double(box.midX)
              let nearAnchor = hadLock && abs(midX - prevAnchorX) <= 0.20
              if nearAnchor {
                lockedStillPresent = true
              }
              var score = area * (0.65 + 0.35 * conf)
              if nearAnchor {
                score *= 1.30
                if score > lockedScoreVal {
                  lockedScoreVal = score
                }
              } else if hadLock && abs(midX - prevX) < 0.22 {
                score *= 1.15
              }
              if score > bestScore {
                bestScore = score
                bestX = midX
                bestScoreVal = score
                bestFramesSeen = 3
                trackingMode = "human"
              }
            }
          }
        } catch {
          // Fallback to Priority 4
        }
      }

      // Priority 4: Wide scene / no clear person -> most salient subject in frame
      if bestX == nil {
        do {
          let saliencyReq = VNGenerateAttentionBasedSaliencyImageRequest()
          try handler.perform([saliencyReq])
          if let obs = saliencyReq.results?.first,
             let objects = obs.salientObjects,
             !objects.isEmpty {
            targetCount = objects.count
            var bestArea: Double = -1
            for obj in objects {
              let box = obj.boundingBox
              let area = Double(box.width * box.height)
              if area > bestArea {
                bestArea = area
                bestX = Double(box.midX)
                bestScoreVal = area
                bestFramesSeen = 2
                trackingMode = "subject"
              }
            }
          }
        } catch {
          // Ignore single-frame errors
        }
      }

      let capturedAspect = frameAspect
      let finalBestScore = bestScoreVal
      let finalLockedScore = lockedScoreVal
      let finalLockedPresent = lockedStillPresent
      let finalFramesSeen = bestFramesSeen
      let finalIsSpeaking = bestIsSpeaking

      DispatchQueue.main.async { [weak self] in
        guard let self else { return }
        self.isAnalyzing = false
        guard self.isEnabled, let detectedX = bestX else {
          if self.hasFaceLock {
            self.missingLockFrames += 1
          }
          return
        }

        let clampedX = max(0.05, min(0.95, detectedX))
        let now = CACurrentMediaTime()

        if !self.hasFaceLock {
          // Avoid locking immediately onto extreme edge noise if multi-target or saliency edge
          self.hasFaceLock = true
          self.lockedAnchorX = clampedX
          self.lockedMode = trackingMode
          self.lockSwitchTime = now
          self.smoothedX = clampedX
          self.challengerCount = 0
          self.missingLockFrames = 0
          self.lastEmittedX = clampedX
          self.lastEmitTime = now
          self.publishTrack(
            x: self.smoothedX,
            count: targetCount,
            mode: trackingMode,
            aspect: capturedAspect,
            transition: "lock"
          )
          return
        }

        // Never drop an active person lock for saliency after a 1-2 frame blink
        if trackingMode == "subject" && self.lockedMode != "subject" && !finalLockedPresent {
          self.missingLockFrames += 1
          if self.missingLockFrames < 4 {
            return
          }
        }

        let distFromAnchor = abs(clampedX - self.lockedAnchorX)
        if distFromAnchor <= 0.15 {
          // Staying on the same character -> reset switch/missing counters and apply head-jitter deadzone
          self.missingLockFrames = 0
          self.challengerCount = 0
          self.lockedAnchorX = self.lockedAnchorX * 0.65 + clampedX * 0.35
          if trackingMode == "speaker" || self.lockedMode == "subject" {
            self.lockedMode = trackingMode
          }
          let jitter = abs(clampedX - self.smoothedX)
          if jitter <= 0.035 {
            self.smoothedX = self.smoothedX * 0.90 + clampedX * 0.10
          } else {
            self.smoothedX = self.smoothedX * 0.72 + clampedX * 0.28
          }
          if abs(self.smoothedX - self.lastEmittedX) >= 0.024 {
            self.lastEmittedX = self.smoothedX
            self.lastEmitTime = now
            self.publishTrack(
              x: self.smoothedX,
              count: targetCount,
              mode: trackingMode,
              aspect: capturedAspect,
              transition: "follow"
            )
          }
          return
        }

        // Candidate is a different character or scene region
        if finalLockedPresent {
          self.missingLockFrames = 0
        } else {
          self.missingLockFrames += 1
        }

        // Edge-extra filter: never whip to a transient person at outer 6% edges while current target is still present
        if finalLockedPresent && (clampedX < 0.06 || clampedX > 0.94) {
          self.challengerCount = 0
          return
        }

        if abs(clampedX - self.challengerX) <= 0.14 {
          self.challengerCount += 1
          self.challengerX = self.challengerX * 0.6 + clampedX * 0.4
        } else {
          self.challengerX = clampedX
          self.challengerCount = 1
        }

        let dwellElapsed = now - self.lockSwitchTime
        let isPriorityUpgrade = self.lockedMode == "subject" && (trackingMode == "face" || trackingMode == "speaker") && finalFramesSeen >= 2
        let isHardCutOrGone = !finalLockedPresent && self.missingLockFrames >= 3 && self.challengerCount >= 2 && finalFramesSeen >= 2
        let isConfirmedSwitch = finalLockedPresent
          && dwellElapsed >= 2.35
          && self.challengerCount >= 3
          && finalFramesSeen >= 3
          && ((finalIsSpeaking && self.lockedMode != "speaker") || finalBestScore >= max(finalLockedScore, 0.0001) * 1.48)

        guard isPriorityUpgrade || isHardCutOrGone || isConfirmedSwitch else {
          return
        }

        let transitionKind = (isHardCutOrGone || isPriorityUpgrade) ? "cut" : "switch"
        self.lockedAnchorX = clampedX
        self.lockedMode = trackingMode
        self.lockSwitchTime = now
        self.challengerCount = 0
        self.missingLockFrames = 0
        self.smoothedX = clampedX
        self.lastEmittedX = clampedX
        self.lastEmitTime = now
        self.publishTrack(
          x: self.smoothedX,
          count: targetCount,
          mode: trackingMode,
          aspect: capturedAspect,
          transition: transitionKind
        )
      }
    }
  }

  func cleanup() {
    isEnabled = false
    sampleTimer?.invalidate()
    sampleTimer = nil
    currentItemObserver?.invalidate()
    currentItemObserver = nil
    detachOutput()
    observedPlayer = nil
    attachedItem = nil
  }

  deinit {
    cleanup()
  }
}
#endif

#if !os(tvOS) && canImport(Metal)
private struct DvaContrastUniforms {
  var quadScale: SIMD4<Float>   // (scaleX, scaleY, saturate, contrast)
  var colorParams: SIMD4<Float> // (brightness, hueCos, hueSin, mixFactor)
}

private struct DvaContrastPresetValues: Equatable, Sendable {
  let saturate: Float
  let contrast: Float
  let brightness: Float
  let hueDeg: Float

  static let off = DvaContrastPresetValues(saturate: 1.0, contrast: 1.0, brightness: 1.0, hueDeg: 0.0)
  // Calibrated 1:1 with web player filter presets
  static let low = DvaContrastPresetValues(saturate: 1.02, contrast: 1.04, brightness: 1.00, hueDeg: -2.0)
  static let high = DvaContrastPresetValues(saturate: 1.06, contrast: 1.08, brightness: 1.04, hueDeg: -2.0)
  static let veryHigh = DvaContrastPresetValues(saturate: 1.08, contrast: 1.10, brightness: 1.06, hueDeg: -2.0)

  static func resolve(_ raw: String) -> DvaContrastPresetValues {
    switch raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
    case "low", "thap":
      return .low
    case "very_high", "rat_cao", "veryhigh":
      return .veryHigh
    case "high", "cao", "on":
      return .high
    default:
      return .off
    }
  }
}

private let dvaContrastMetalShaderSource = """
#include <metal_stdlib>
using namespace metal;

struct DvaVertexOut {
  float4 position [[position]];
  float2 texCoord;
};

struct DvaContrastUniforms {
  float4 quadScale;
  float4 colorParams;
};

vertex DvaVertexOut dvaContrastVertex(uint vid [[vertex_id]],
                                      constant DvaContrastUniforms &u [[buffer(0)]]) {
  float2 pos = float2((vid & 1u) != 0u ? 1.0 : -1.0, (vid & 2u) != 0u ? 1.0 : -1.0);
  float2 uv  = float2((vid & 1u) != 0u ? 1.0 :  0.0, (vid & 2u) != 0u ? 0.0 :  1.0);
  DvaVertexOut out;
  out.position = float4(pos * u.quadScale.xy, 0.0, 1.0);
  out.texCoord = uv;
  return out;
}

fragment float4 dvaContrastFragment(DvaVertexOut in [[stage_in]],
                                    texture2d<float> srcTex [[texture(0)]],
                                    constant DvaContrastUniforms &u [[buffer(0)]]) {
  constexpr sampler linearSampler(coord::normalized,
                                  address::clamp_to_edge,
                                  filter::linear);
  float3 srcRgb = srcTex.sample(linearSampler, in.texCoord).rgb;
  float3 rgb = srcRgb;

  // W3C CSS Filter Effects Level 1 in display-referred sRGB [0..1]:
  // sepia(0) saturate(S) contrast(C) brightness(B) hue-rotate(deg)
  float sat = u.quadScale.z;
  float lum = dot(rgb, float3(0.2126, 0.7152, 0.0722));
  rgb = mix(float3(lum), rgb, sat);

  float con = u.quadScale.w;
  rgb = clamp((rgb - 0.5) * con + 0.5, 0.0, 1.0);

  float bri = u.colorParams.x;
  rgb = clamp(rgb * bri, 0.0, 1.0);

  float ca = u.colorParams.y;
  float sa = u.colorParams.z;
  float3 rRow = float3(0.213 + ca * 0.787 - sa * 0.213,
                       0.715 - ca * 0.715 - sa * 0.715,
                       0.072 - ca * 0.072 + sa * 0.928);
  float3 gRow = float3(0.213 - ca * 0.213 + sa * 0.143,
                       0.715 + ca * 0.285 + sa * 0.140,
                       0.072 - ca * 0.072 - sa * 0.283);
  float3 bRow = float3(0.213 - ca * 0.213 - sa * 0.787,
                       0.715 - ca * 0.715 + sa * 0.715,
                       0.072 + ca * 0.928 + sa * 0.072);
  float3 enhancedRgb = clamp(float3(dot(rgb, rRow), dot(rgb, gRow), dot(rgb, bRow)), 0.0, 1.0);

  float mixFactor = clamp(u.colorParams.w, 0.0, 1.0);
  float3 finalRgb = mix(srcRgb, enhancedRgb, mixFactor);
  return float4(finalRgb, 1.0);
}
"""

private final class DvaSharedMetalContext: @unchecked Sendable {
  static let shared = DvaSharedMetalContext()
  let device: MTLDevice?
  let commandQueue: MTLCommandQueue?
  let pipelineState: MTLRenderPipelineState?

  private init() {
    guard let dev = MTLCreateSystemDefaultDevice(),
          let queue = dev.makeCommandQueue(),
          let lib = try? dev.makeLibrary(source: dvaContrastMetalShaderSource, options: nil),
          let vFn = lib.makeFunction(name: "dvaContrastVertex"),
          let fFn = lib.makeFunction(name: "dvaContrastFragment") else {
      self.device = nil
      self.commandQueue = nil
      self.pipelineState = nil
      return
    }
    let desc = MTLRenderPipelineDescriptor()
    desc.vertexFunction = vFn
    desc.fragmentFunction = fFn
    desc.colorAttachments[0].pixelFormat = .bgra8Unorm
    self.device = dev
    self.commandQueue = queue
    self.pipelineState = try? dev.makeRenderPipelineState(descriptor: desc)
  }
}

private final class DvaMetalContrastRenderer: @unchecked Sendable {
  private let mtlDevice: MTLDevice
  private let mtlCommandQueue: MTLCommandQueue
  private let pipelineState: MTLRenderPipelineState
  private var textureCache: CVMetalTextureCache?
  private weak var metalLayer: CAMetalLayer?
  private let renderQueue = DispatchQueue(label: "com.dangvietanh.dvaplay.contrastmetal", qos: .userInteractive)
  private let stateLock = NSLock()

  private var drawableSize: CGSize = .zero
  private var gravityRaw: String = AVLayerVideoGravity.resizeAspect.rawValue
  private var preset: DvaContrastPresetValues = .high
  private var isActiveFlag: Bool = true
  private var isEnabledFlag: Bool = false
  private var inFlight: Bool = false
  private var needsForceRedraw: Bool = false
  private var hasPresentedFirstFrame: Bool = false
  private var lastPixelBuffer: CVPixelBuffer? = nil

  private var mixStartValue: Float = 0.0
  private var mixTargetValue: Float = 0.0
  private var mixStartTime: CFTimeInterval = 0.0
  private var mixDuration: CFTimeInterval = 0.16
  private var currentMixValue: Float = 0.0
  private var pendingFadeOutCallback: Bool = false

  var hasValidDrawableSize: Bool {
    stateLock.lock()
    defer { stateLock.unlock() }
    return drawableSize.width > 0 && drawableSize.height > 0
  }

  init?(context: DvaSharedMetalContext, metalLayer: CAMetalLayer) {
    guard let mtlDevice = context.device,
          let commandQueue = context.commandQueue,
          let pso = context.pipelineState else {
      return nil
    }
    var cache: CVMetalTextureCache? = nil
    guard CVMetalTextureCacheCreate(kCFAllocatorDefault, nil, mtlDevice, nil, &cache) == kCVReturnSuccess,
          let validCache = cache else {
      return nil
    }
    self.mtlDevice = mtlDevice
    self.mtlCommandQueue = commandQueue
    self.pipelineState = pso
    self.textureCache = validCache
    self.metalLayer = metalLayer
  }

  private func evalMixLocked(now: CFTimeInterval) -> (value: Float, animating: Bool) {
    if mixDuration <= 0.001 || abs(mixTargetValue - mixStartValue) < 0.0005 {
      currentMixValue = mixTargetValue
      mixStartValue = mixTargetValue
      return (mixTargetValue, false)
    }
    let elapsed = max(0.0, now - mixStartTime)
    if elapsed >= mixDuration {
      currentMixValue = mixTargetValue
      mixStartValue = mixTargetValue
      return (mixTargetValue, false)
    }
    let tNorm = elapsed / mixDuration
    let eased = Float(tNorm * tNorm * (3.0 - 2.0 * tNorm))
    let val = mixStartValue + (mixTargetValue - mixStartValue) * eased
    currentMixValue = val
    return (val, true)
  }

  func beginMixTransition(to target: Float, duration: CFTimeInterval = 0.16) {
    let now = CACurrentMediaTime()
    stateLock.lock()
    let (cur, _) = evalMixLocked(now: now)
    mixStartValue = cur
    mixTargetValue = max(0.0, min(1.0, target))
    mixStartTime = now
    mixDuration = max(0.001, duration)
    pendingFadeOutCallback = (mixTargetValue <= 0.001)
    needsForceRedraw = true
    stateLock.unlock()
  }

  func snapMix(to value: Float) {
    let clamped = max(0.0, min(1.0, value))
    stateLock.lock()
    mixStartValue = clamped
    mixTargetValue = clamped
    currentMixValue = clamped
    mixDuration = 0.0
    pendingFadeOutCallback = false
    needsForceRedraw = true
    stateLock.unlock()
  }

  func setActive(_ active: Bool) {
    stateLock.lock()
    isActiveFlag = active
    if !active {
      lastPixelBuffer = nil
      hasPresentedFirstFrame = false
      needsForceRedraw = false
      pendingFadeOutCallback = false
    } else {
      needsForceRedraw = true
    }
    let cache = textureCache
    stateLock.unlock()
    if !active, let cache {
      CVMetalTextureCacheFlush(cache, 0)
    }
  }

  func setEnabled(_ enabled: Bool) {
    stateLock.lock()
    if isEnabledFlag != enabled {
      isEnabledFlag = enabled
      if !enabled {
        lastPixelBuffer = nil
        hasPresentedFirstFrame = false
        needsForceRedraw = false
        mixStartValue = 0.0
        mixTargetValue = 0.0
        currentMixValue = 0.0
        mixDuration = 0.0
        pendingFadeOutCallback = false
      } else {
        needsForceRedraw = true
      }
    }
    stateLock.unlock()
  }

  func setDrawableSize(_ size: CGSize) {
    stateLock.lock()
    if drawableSize != size {
      drawableSize = size
      needsForceRedraw = true
    }
    stateLock.unlock()
  }

  func setGravity(_ raw: String) {
    stateLock.lock()
    if gravityRaw != raw {
      gravityRaw = raw
      needsForceRedraw = true
    }
    stateLock.unlock()
  }

  func setPreset(_ next: DvaContrastPresetValues) {
    stateLock.lock()
    if preset != next {
      preset = next
      needsForceRedraw = true
    }
    stateLock.unlock()
  }

  func resetSessionState() {
    stateLock.lock()
    lastPixelBuffer = nil
    hasPresentedFirstFrame = false
    needsForceRedraw = true
    mixStartValue = 0.0
    mixTargetValue = 0.0
    currentMixValue = 0.0
    mixDuration = 0.0
    pendingFadeOutCallback = false
    let cache = textureCache
    stateLock.unlock()
    if let cache {
      CVMetalTextureCacheFlush(cache, 0)
    }
  }

  func tick(
    output: AVPlayerItemVideoOutput,
    fallbackItemTime: CMTime?,
    isPausedPlayback: Bool,
    onFirstFramePresented: @escaping @MainActor @Sendable () -> Void,
    onFadeOutComplete: @escaping @MainActor @Sendable () -> Void
  ) {
    let now = CACurrentMediaTime()
    let hostTime = output.itemTime(forHostTime: now)
    let hasHostNew = hostTime.isValid && output.hasNewPixelBuffer(forItemTime: hostTime)

    stateLock.lock()
    let activeNow = isActiveFlag && isEnabledFlag
    let forceNow = needsForceRedraw
    let dSize = drawableSize
    let busy = inFlight
    let firstDone = hasPresentedFirstFrame
    let mixEval = evalMixLocked(now: now)
    let isAnimatingMix = mixEval.animating
    let shouldNotifyFadeOut = pendingFadeOutCallback && !isAnimatingMix && mixTargetValue <= 0.001
    if !activeNow || busy || dSize.width <= 0 || dSize.height <= 0 {
      stateLock.unlock()
      return
    }
    if isPausedPlayback && firstDone && !forceNow && !hasHostNew && !isAnimatingMix && !shouldNotifyFadeOut {
      stateLock.unlock()
      return
    }
    if !hasHostNew && firstDone && !forceNow && !isAnimatingMix && !shouldNotifyFadeOut {
      stateLock.unlock()
      return
    }
    inFlight = true
    stateLock.unlock()

    let outBox = DvaSendableBox(output)
    let fallbackT = fallbackItemTime
    renderQueue.async { [weak self] in
      guard let self else { return }
      self.renderFrameOnQueue(
        outputBox: outBox,
        hostTime: hostTime,
        hasHostNew: hasHostNew,
        fallbackTime: fallbackT,
        mixFactor: mixEval.value,
        triggerFadeOutComplete: shouldNotifyFadeOut,
        onFirstFramePresented: onFirstFramePresented,
        onFadeOutComplete: onFadeOutComplete
      )
    }
  }

  private func renderFrameOnQueue(
    outputBox: DvaSendableBox<AVPlayerItemVideoOutput>,
    hostTime: CMTime,
    hasHostNew: Bool,
    fallbackTime: CMTime?,
    mixFactor: Float,
    triggerFadeOutComplete: Bool,
    onFirstFramePresented: @escaping @MainActor @Sendable () -> Void,
    onFadeOutComplete: @escaping @MainActor @Sendable () -> Void
  ) {
    defer {
      stateLock.lock()
      inFlight = false
      stateLock.unlock()
    }

    stateLock.lock()
    let canDraw = isActiveFlag && isEnabledFlag
    let dSize = drawableSize
    let grav = gravityRaw
    let curPreset = preset
    let cachedBuf = lastPixelBuffer
    let firstDone = hasPresentedFirstFrame
    let layer = metalLayer
    let texCache = textureCache
    stateLock.unlock()

    guard canDraw, let layer, let texCache, dSize.width > 0, dSize.height > 0 else {
      return
    }

    let output = outputBox.value
    var freshBuf: CVPixelBuffer? = nil
    if hasHostNew || !firstDone {
      if hostTime.isValid {
        freshBuf = output.copyPixelBuffer(forItemTime: hostTime, itemTimeForDisplay: nil)
      }
      if freshBuf == nil, let fb = fallbackTime, fb.isValid, fb.isNumeric {
        freshBuf = output.copyPixelBuffer(forItemTime: fb, itemTimeForDisplay: nil)
      }
    }

    let activeBuf: CVPixelBuffer
    if let fresh = freshBuf {
      stateLock.lock()
      lastPixelBuffer = fresh
      needsForceRedraw = false
      stateLock.unlock()
      activeBuf = fresh
    } else if let prev = cachedBuf {
      stateLock.lock()
      needsForceRedraw = false
      stateLock.unlock()
      activeBuf = prev
    } else {
      if triggerFadeOutComplete {
        stateLock.lock()
        pendingFadeOutCallback = false
        stateLock.unlock()
        DispatchQueue.main.async {
          MainActor.assumeIsolated {
            onFadeOutComplete()
          }
        }
      }
      return
    }

    let bufW = CVPixelBufferGetWidth(activeBuf)
    let bufH = CVPixelBufferGetHeight(activeBuf)
    guard bufW > 0, bufH > 0 else { return }

    var cvTex: CVMetalTexture? = nil
    let texRes = CVMetalTextureCacheCreateTextureFromImage(
      kCFAllocatorDefault,
      texCache,
      activeBuf,
      nil,
      .bgra8Unorm,
      bufW,
      bufH,
      0,
      &cvTex
    )
    guard texRes == kCVReturnSuccess,
          let validCvTex = cvTex,
          let srcTexture = CVMetalTextureGetTexture(validCvTex) else {
      return
    }

    let viewW = Double(dSize.width)
    let viewH = Double(dSize.height)
    let srcW = Double(bufW)
    let srcH = Double(bufH)
    let viewAspect = viewW / max(1.0, viewH)
    let srcAspect = srcW / max(1.0, srcH)

    let scaleX: Float
    let scaleY: Float
    if grav == AVLayerVideoGravity.resize.rawValue {
      scaleX = 1.0
      scaleY = 1.0
    } else if grav == AVLayerVideoGravity.resizeAspectFill.rawValue {
      if srcAspect >= viewAspect {
        scaleX = Float(srcAspect / viewAspect)
        scaleY = 1.0
      } else {
        scaleX = 1.0
        scaleY = Float(viewAspect / srcAspect)
      }
    } else {
      if srcAspect >= viewAspect {
        scaleX = 1.0
        scaleY = Float(viewAspect / srcAspect)
      } else {
        scaleX = Float(srcAspect / viewAspect)
        scaleY = 1.0
      }
    }

    let hueRad = curPreset.hueDeg * Float.pi / 180.0
    var uniforms = DvaContrastUniforms(
      quadScale: SIMD4<Float>(scaleX, scaleY, curPreset.saturate, curPreset.contrast),
      colorParams: SIMD4<Float>(curPreset.brightness, cos(hueRad), sin(hueRad), mixFactor)
    )

    stateLock.lock()
    let stillActive = isActiveFlag && isEnabledFlag
    stateLock.unlock()
    guard stillActive, let drawable = layer.nextDrawable() else {
      return
    }

    let passDesc = MTLRenderPassDescriptor()
    passDesc.colorAttachments[0].texture = drawable.texture
    passDesc.colorAttachments[0].loadAction = .clear
    passDesc.colorAttachments[0].storeAction = .store
    passDesc.colorAttachments[0].clearColor = MTLClearColor(red: 0, green: 0, blue: 0, alpha: 0)

    guard let commandBuffer = mtlCommandQueue.makeCommandBuffer(),
          let encoder = commandBuffer.makeRenderCommandEncoder(descriptor: passDesc) else {
      return
    }

    encoder.setRenderPipelineState(pipelineState)
    encoder.setVertexBytes(&uniforms, length: MemoryLayout<DvaContrastUniforms>.stride, index: 0)
    encoder.setFragmentBytes(&uniforms, length: MemoryLayout<DvaContrastUniforms>.stride, index: 0)
    encoder.setFragmentTexture(srcTexture, index: 0)
    encoder.drawPrimitives(type: .triangleStrip, vertexStart: 0, vertexCount: 4)
    encoder.endEncoding()

    stateLock.lock()
    let safeToCommit = isActiveFlag && isEnabledFlag
    let needFirstNotify = !hasPresentedFirstFrame && safeToCommit
    if needFirstNotify {
      hasPresentedFirstFrame = true
    }
    if triggerFadeOutComplete {
      pendingFadeOutCallback = false
    }
    stateLock.unlock()

    guard safeToCommit else {
      return
    }

    commandBuffer.present(drawable)
    commandBuffer.commit()
    CVMetalTextureCacheFlush(texCache, 0)

    if needFirstNotify {
      DispatchQueue.main.async {
        MainActor.assumeIsolated {
          onFirstFramePresented()
        }
      }
    }
    if triggerFadeOutComplete {
      DispatchQueue.main.async {
        MainActor.assumeIsolated {
          onFadeOutComplete()
        }
      }
    }
  }

  func cleanup() {
    stateLock.lock()
    isActiveFlag = false
    isEnabledFlag = false
    lastPixelBuffer = nil
    pendingFadeOutCallback = false
    let cache = textureCache
    textureCache = nil
    metalLayer = nil
    stateLock.unlock()
    if let cache {
      CVMetalTextureCacheFlush(cache, 0)
    }
  }
}

@MainActor
private final class DvaDisplayLinkProxy: NSObject {
  weak var target: DvaVideoContrastOverlayView?
  init(target: DvaVideoContrastOverlayView) {
    self.target = target
  }
  @objc func onTick(_ link: CADisplayLink) {
    target?.stepFrame()
  }
}

private final class DvaVideoContrastOverlayView: UIView {
  override class var layerClass: AnyClass {
    return CAMetalLayer.self
  }

  private var renderer: DvaMetalContrastRenderer?
  private var displayLink: CADisplayLink?
  private var displayLinkProxy: DvaDisplayLinkProxy?
  private var videoOutput: AVPlayerItemVideoOutput?
  private weak var observedPlayer: AVPlayer?
  private weak var attachedItem: AVPlayerItem?
  private var currentItemObserver: NSKeyValueObservation?
  private var externalPlaybackObserver: NSKeyValueObservation?
  private var videoGravityObserver: NSKeyValueObservation?
  private var isAppActive: Bool = true
  private var transitionGeneration: Int = 0
  private var isFadingOut: Bool = false
  private var lastActivePreset: DvaContrastPresetValues = .high

  weak var ownerPlayerViewController: AVPlayerViewController? {
    didSet {
      observeVideoGravity()
    }
  }

  var contrastPreset: String = "high" {
    didSet {
      let resolved = DvaContrastPresetValues.resolve(contrastPreset)
      if resolved != .off {
        lastActivePreset = resolved
        renderer?.setPreset(resolved)
        if isEnabled {
          stepFrame()
        } else if isPrewarmed {
          stepFrame(allowPrewarmSingleShot: true)
        }
      }
    }
  }

  var isEnabled: Bool = false {
    didSet {
      if oldValue != isEnabled {
        updateActiveState()
      }
    }
  }

  var isPrewarmed: Bool = false {
    didSet {
      if oldValue != isPrewarmed {
        updateActiveState()
      }
    }
  }

  var isLowFps: Bool = false {
    didSet {
      if oldValue != isLowFps {
        applyDisplayLinkFrameRate()
      }
    }
  }

  var isInPictureInPicture: Bool = false {
    didSet {
      if oldValue != isInPictureInPicture {
        updateActiveState()
      }
    }
  }

  static func makeOverlay() -> DvaVideoContrastOverlayView? {
    let ctx = DvaSharedMetalContext.shared
    guard ctx.device != nil, ctx.commandQueue != nil, ctx.pipelineState != nil else {
      return nil
    }
    return DvaVideoContrastOverlayView(context: ctx)
  }

  private init(context: DvaSharedMetalContext) {
    super.init(frame: .zero)
    self.isOpaque = false
    self.backgroundColor = .clear
    self.isUserInteractionEnabled = false
    self.alpha = 0.0
    self.isHidden = true

    if let mLayer = self.layer as? CAMetalLayer, let mtlDevice = context.device {
      mLayer.device = mtlDevice
      mLayer.pixelFormat = .bgra8Unorm
      mLayer.framebufferOnly = true
      mLayer.isOpaque = false
      mLayer.maximumDrawableCount = 3
      mLayer.allowsNextDrawableTimeout = true
      if let srgb = CGColorSpace(name: CGColorSpace.sRGB) {
        mLayer.colorspace = srgb
      }
      self.renderer = DvaMetalContrastRenderer(context: context, metalLayer: mLayer)
    }

    self.isAppActive = UIApplication.shared.applicationState == .active
    renderer?.setActive(self.isAppActive)
    renderer?.setPreset(lastActivePreset)

    let nc = NotificationCenter.default
    nc.addObserver(
      self,
      selector: #selector(handleAppDidEnterBackground),
      name: UIApplication.didEnterBackgroundNotification,
      object: nil
    )
    nc.addObserver(
      self,
      selector: #selector(handleAppDidBecomeActive),
      name: UIApplication.didBecomeActiveNotification,
      object: nil
    )
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window != nil {
      syncMetalLayerGeometry()
    }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    syncMetalLayerGeometry()
  }

  private func syncMetalLayerGeometry() {
    guard let mLayer = self.layer as? CAMetalLayer else { return }
    let scale = (self.traitCollection.displayScale > 0)
      ? self.traitCollection.displayScale
      : (self.window?.screen.scale ?? UIScreen.main.scale)
    if abs(mLayer.contentsScale - scale) > 0.01 {
      mLayer.contentsScale = scale
    }
    let wPx = Int((bounds.width * scale).rounded())
    let hPx = Int((bounds.height * scale).rounded())
    if wPx > 0 && hPx > 0 {
      let nextSize = CGSize(width: wPx, height: hPx)
      if mLayer.drawableSize != nextSize {
        mLayer.drawableSize = nextSize
      }
      renderer?.setDrawableSize(nextSize)
    }
  }

  private func applyDisplayLinkFrameRate() {
    guard let dl = displayLink else { return }
    if #available(iOS 15.0, *) {
      if isLowFps {
        dl.preferredFrameRateRange = CAFrameRateRange(minimum: 15, maximum: 24, preferred: 20)
      } else {
        dl.preferredFrameRateRange = CAFrameRateRange(minimum: 30, maximum: 120, preferred: 60)
      }
    }
  }

  private func observeVideoGravity() {
    videoGravityObserver?.invalidate()
    videoGravityObserver = nil
    guard let pvc = ownerPlayerViewController else { return }
    renderer?.setGravity(pvc.videoGravity.rawValue)
    videoGravityObserver = pvc.observe(\\.videoGravity, options: [.new]) { [weak self] _, _ in
      DispatchQueue.main.async {
        MainActor.assumeIsolated {
          guard let self else { return }
          if let grav = self.ownerPlayerViewController?.videoGravity.rawValue {
            self.renderer?.setGravity(grav)
          }
          if self.isEnabled {
            self.stepFrame()
          } else if self.isPrewarmed {
            self.stepFrame(allowPrewarmSingleShot: true)
          }
        }
      }
    }
  }

  @objc private func handleAppDidEnterBackground() {
    isAppActive = false
    renderer?.setActive(false)
    updateActiveState()
  }

  @objc private func handleAppDidBecomeActive() {
    isAppActive = true
    renderer?.setActive(true)
    updateActiveState()
  }

  func setAVPlayer(_ player: AVPlayer?) {
    if observedPlayer === player {
      attachToItem(player?.currentItem)
      return
    }
    currentItemObserver?.invalidate()
    currentItemObserver = nil
    externalPlaybackObserver?.invalidate()
    externalPlaybackObserver = nil
    detachOutput()
    observedPlayer = player
    guard let player else {
      updateActiveState()
      return
    }
    attachToItem(player.currentItem)
    currentItemObserver = player.observe(\\.currentItem, options: [.new]) { [weak self] avPlayer, _ in
      DispatchQueue.main.async {
        MainActor.assumeIsolated {
          self?.attachToItem(avPlayer.currentItem)
        }
      }
    }
    externalPlaybackObserver = player.observe(\\.isExternalPlaybackActive, options: [.new]) { [weak self] _, _ in
      DispatchQueue.main.async {
        MainActor.assumeIsolated {
          self?.updateActiveState()
        }
      }
    }
    updateActiveState()
  }

  private func attachToItem(_ item: AVPlayerItem?) {
    if attachedItem === item {
      if item != nil && observedPlayer?.isExternalPlaybackActive != true {
        ensureOutputAttached()
      }
      return
    }
    detachOutput()
    attachedItem = item
    renderer?.resetSessionState()
    transitionGeneration += 1
    isFadingOut = false
    self.layer.removeAllAnimations()
    self.alpha = 0.0
    self.isHidden = true
    // Attach AVPlayerItemVideoOutput ONCE per item so toggling contrast never forces VideoToolbox reconfiguration
    if item != nil && observedPlayer?.isExternalPlaybackActive != true {
      ensureOutputAttached()
    }
    updateActiveState()
  }

  private func ensureOutputAttached() {
    guard videoOutput == nil, let item = attachedItem else { return }
    guard observedPlayer?.isExternalPlaybackActive != true else { return }
    let attrs: [String: Any] = [
      kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
      kCVPixelBufferMetalCompatibilityKey as String: true
    ]
    let output = AVPlayerItemVideoOutput(pixelBufferAttributes: attrs)
    output.suppressesPlayerRendering = false
    item.add(output)
    videoOutput = output
  }

  private func detachOutput() {
    if let output = videoOutput {
      output.suppressesPlayerRendering = false
      if let item = attachedItem {
        item.remove(output)
      }
    }
    videoOutput = nil
  }

  private func ensureDisplayLinkRunning() {
    if displayLink == nil {
      let proxy = DvaDisplayLinkProxy(target: self)
      let dl = CADisplayLink(target: proxy, selector: #selector(DvaDisplayLinkProxy.onTick(_:)))
      displayLinkProxy = proxy
      displayLink = dl
      applyDisplayLinkFrameRate()
      dl.isPaused = false
      dl.add(to: .main, forMode: .common)
    } else {
      applyDisplayLinkFrameRate()
      displayLink?.isPaused = false
    }
  }

  private func stopDisplayLinkAndOutputImmediately() {
    // Pause displayLink & hide overlay WITHOUT detaching AVPlayerItemVideoOutput (0ms stutter-free re-enable)
    displayLink?.isPaused = true
    renderer?.setEnabled(false)
    self.layer.removeAllAnimations()
    self.alpha = 0.0
    self.isHidden = true
    isFadingOut = false
  }

  private func updateActiveState() {
    let isAirPlay = observedPlayer?.isExternalPlaybackActive == true
    if isAirPlay {
      detachOutput()
    } else if attachedItem != nil {
      ensureOutputAttached()
    }

    let canRender = isAppActive && !isInPictureInPicture && !isAirPlay && attachedItem != nil
    let shouldRunLoop = isEnabled && canRender
    let shouldPrewarmOnly = !isEnabled && isPrewarmed && canRender

    if shouldRunLoop {
      transitionGeneration += 1
      let alreadyVisible = !self.isHidden && self.alpha > 0.01
      isFadingOut = false
      renderer?.setPreset(lastActivePreset)
      renderer?.setEnabled(true)
      renderer?.beginMixTransition(to: 1.0, duration: 0.16)
      syncMetalLayerGeometry()
      if let grav = ownerPlayerViewController?.videoGravity.rawValue {
        renderer?.setGravity(grav)
      }
      ensureOutputAttached()
      ensureDisplayLinkRunning()
      if alreadyVisible {
        self.alpha = 1.0
        self.isHidden = false
      }
      stepFrame()
    } else if shouldPrewarmOnly {
      transitionGeneration += 1
      isFadingOut = false
      displayLink?.isPaused = true
      self.layer.removeAllAnimations()
      self.alpha = 0.0
      self.isHidden = true
      renderer?.setPreset(lastActivePreset)
      renderer?.setEnabled(true)
      renderer?.snapMix(to: 1.0)
      syncMetalLayerGeometry()
      if let grav = ownerPlayerViewController?.videoGravity.rawValue {
        renderer?.setGravity(grav)
      }
      ensureOutputAttached()
      stepFrame(allowPrewarmSingleShot: true)
    } else if !isEnabled && canRender && !self.isHidden && self.alpha > 0.01 {
      // Smoothly interpolate Metal mixFactor 1.0 -> 0.0 over 160ms while keeping lastActivePreset
      transitionGeneration += 1
      let gen = transitionGeneration
      isFadingOut = true
      renderer?.setPreset(lastActivePreset)
      renderer?.setEnabled(true)
      renderer?.beginMixTransition(to: 0.0, duration: 0.16)
      ensureOutputAttached()
      ensureDisplayLinkRunning()
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { [weak self] in
        MainActor.assumeIsolated {
          guard let self else { return }
          guard self.transitionGeneration == gen && !self.isEnabled && self.isFadingOut else { return }
          self.stopDisplayLinkAndOutputImmediately()
        }
      }
    } else {
      transitionGeneration += 1
      stopDisplayLinkAndOutputImmediately()
    }
  }

  func stepFrame(allowPrewarmSingleShot: Bool = false) {
    let isAirPlay = observedPlayer?.isExternalPlaybackActive == true
    let allowDuringFadeOut = isFadingOut && !isEnabled
    let canDrawNow = (isEnabled || allowDuringFadeOut || (allowPrewarmSingleShot && isPrewarmed))
      && isAppActive
      && !isInPictureInPicture
      && !isAirPlay
      && UIApplication.shared.applicationState != .background
    guard canDrawNow else {
      if !isEnabled && !isPrewarmed && !isFadingOut {
        self.alpha = 0.0
        self.isHidden = true
      }
      return
    }
    if renderer?.hasValidDrawableSize != true {
      syncMetalLayerGeometry()
    }
    ensureOutputAttached()
    guard let output = videoOutput, let renderer else { return }
    let isPausedNow = (observedPlayer?.rate ?? 0) <= 0.01
    let curTime = attachedItem?.currentTime()
    let gen = transitionGeneration
    renderer.tick(
      output: output,
      fallbackItemTime: curTime,
      isPausedPlayback: isPausedNow,
      onFirstFramePresented: { [weak self] in
        guard let self else { return }
        guard self.isEnabled
                && !self.isFadingOut
                && self.isAppActive
                && !self.isInPictureInPicture
                && self.observedPlayer?.isExternalPlaybackActive != true else {
          return
        }
        if self.isHidden || self.alpha < 0.99 {
          self.alpha = 1.0
          self.isHidden = false
        }
      },
      onFadeOutComplete: { [weak self] in
        guard let self else { return }
        guard self.transitionGeneration == gen && !self.isEnabled && self.isFadingOut else { return }
        self.stopDisplayLinkAndOutputImmediately()
      }
    )
  }

  func cleanup() {
    NotificationCenter.default.removeObserver(self)
    currentItemObserver?.invalidate()
    currentItemObserver = nil
    externalPlaybackObserver?.invalidate()
    externalPlaybackObserver = nil
    videoGravityObserver?.invalidate()
    videoGravityObserver = nil
    displayLink?.invalidate()
    displayLink = nil
    displayLinkProxy = nil
    detachOutput()
    renderer?.cleanup()
    renderer = nil
    observedPlayer = nil
    attachedItem = nil
  }

  deinit {
    cleanup()
  }
}
#endif

#if !os(tvOS)
private struct DvaPipCueItem: Decodable, Sendable {
  let s: Double
  let e: Double
  let t: String
  let top: Int?
}

private func dvaVideoViewStableHash(_ input: String) -> String {
  var h: UInt64 = 14695981039346656037
  for b in input.utf8 {
    h ^= UInt64(b)
    h = h &* 1099511628211
  }
  return String(format: "%016llx", h)
}

private func dvaPersistPipCuesTemp(_ trimmedJson: String, currentUrlStr: String?, allowClearActive: Bool) {
  let dir = FileManager.default.temporaryDirectory.appendingPathComponent("dva_pip_cues", isDirectory: true)
  try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
  let activeUrl = dir.appendingPathComponent("active.json")
  if trimmedJson.isEmpty {
    if allowClearActive {
      try? FileManager.default.removeItem(at: activeUrl)
    }
  } else if let data = trimmedJson.data(using: .utf8) {
    try? data.write(to: activeUrl, options: .atomic)
  }
  if let urlStr = currentUrlStr, !urlStr.isEmpty {
    let urlTarget = dir.appendingPathComponent("\\(dvaVideoViewStableHash(urlStr)).json")
    if trimmedJson.isEmpty {
      if allowClearActive {
        try? FileManager.default.removeItem(at: urlTarget)
      }
    } else if let data = trimmedJson.data(using: .utf8) {
      try? data.write(to: urlTarget, options: .atomic)
    }
  }
}

private final class DvaPipSubtitleRenderer: @unchecked Sendable {
  private let lock = NSLock()
  private var lastJsonHash: Int = 0
  private var lastHasCues: Bool = false
  private var _isPipActive: Bool = false

  var isPipActive: Bool {
    get {
      lock.lock()
      defer { lock.unlock() }
      return _isPipActive
    }
    set {
      lock.lock()
      _isPipActive = newValue
      lock.unlock()
    }
  }

  var hasCues: Bool {
    lock.lock()
    defer { lock.unlock() }
    return lastHasCues
  }

  func load(json: String) {
    let trimmed = json.trimmingCharacters(in: .whitespacesAndNewlines)
    let h = trimmed.hashValue
    lock.lock()
    if h == lastJsonHash && ((!trimmed.isEmpty && lastHasCues) || (trimmed.isEmpty && !lastHasCues)) {
      lock.unlock()
      return
    }
    lock.unlock()

    if trimmed.isEmpty {
      lock.lock()
      lastJsonHash = h
      lastHasCues = false
      lock.unlock()
      return
    }

    guard let data = trimmed.data(using: .utf8),
          let decoded = try? JSONDecoder().decode([DvaPipCueItem].self, from: data) else {
      return
    }
    let hasValid = decoded.contains { !$0.t.isEmpty && $0.e > $0.s }
    lock.lock()
    lastJsonHash = h
    lastHasCues = hasValid
    lock.unlock()
  }

  func clearCache() {}
}

private func dvaMakePipKeepAliveWavData() -> Data {
  let sampleRate: UInt32 = 8000
  let numChannels: UInt16 = 1
  let bitsPerSample: UInt16 = 16
  let numSamples: UInt32 = 8000
  let dataSize: UInt32 = numSamples * UInt32(numChannels) * UInt32(bitsPerSample / 8)
  let byteRate: UInt32 = sampleRate * UInt32(numChannels) * UInt32(bitsPerSample / 8)
  let blockAlign: UInt16 = numChannels * (bitsPerSample / 8)
  let chunkSize: UInt32 = 36 + dataSize

  var header = Data()
  header.append(contentsOf: "RIFF".utf8)
  var cs = chunkSize.littleEndian
  header.append(Data(bytes: &cs, count: 4))
  header.append(contentsOf: "WAVE".utf8)
  header.append(contentsOf: "fmt ".utf8)
  var sub1: UInt32 = UInt32(16).littleEndian
  header.append(Data(bytes: &sub1, count: 4))
  var audioFmt: UInt16 = UInt16(1).littleEndian
  header.append(Data(bytes: &audioFmt, count: 2))
  var ch = numChannels.littleEndian
  header.append(Data(bytes: &ch, count: 2))
  var sr = sampleRate.littleEndian
  header.append(Data(bytes: &sr, count: 4))
  var br = byteRate.littleEndian
  header.append(Data(bytes: &br, count: 4))
  var ba = blockAlign.littleEndian
  header.append(Data(bytes: &ba, count: 2))
  var bps = bitsPerSample.littleEndian
  header.append(Data(bytes: &bps, count: 2))
  header.append(contentsOf: "data".utf8)
  var ds = dataSize.littleEndian
  header.append(Data(bytes: &ds, count: 4))
  header.append(Data(count: Int(dataSize)))
  return header
}

private final class DvaPipBackgroundAudioKeepAlive: @unchecked Sendable {
  static let shared = DvaPipBackgroundAudioKeepAlive()

  private let lock = NSLock()
  private var activeOwnerIds = Set<ObjectIdentifier>()
#if canImport(UIKit)
  nonisolated(unsafe) private var bgTaskId: UIBackgroundTaskIdentifier = .invalid
  nonisolated(unsafe) private var rearmGeneration: Int = 0
  nonisolated(unsafe) private var silentPlayer: AVAudioPlayer? = nil
#endif

  private var hasActiveOwners: Bool {
    lock.lock()
    defer { lock.unlock() }
    return !activeOwnerIds.isEmpty
  }

  private init() {
#if canImport(UIKit)
    let nc = NotificationCenter.default
    nc.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) { [weak self] _ in
      MainActor.assumeIsolated {
        guard let self, self.hasActiveOwners else { return }
        self.ensureRunningOnMain()
      }
    }
    nc.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
      MainActor.assumeIsolated {
        guard let self, self.hasActiveOwners else { return }
        self.ensureRunningOnMain()
      }
    }
    nc.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { [weak self] _ in
      MainActor.assumeIsolated {
        self?.stopRunningOnMain()
      }
    }
    nc.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
      MainActor.assumeIsolated {
        self?.stopRunningOnMain()
      }
    }
    nc.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] notif in
      let typeVal = (notif.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt) ?? 0
      MainActor.assumeIsolated {
        guard let self else { return }
        if let interType = AVAudioSession.InterruptionType(rawValue: typeVal) {
          if interType == .began {
            self.silentPlayer?.pause()
          } else if interType == .ended && self.hasActiveOwners && UIApplication.shared.applicationState != .active {
            self.ensureRunningOnMain()
          }
        }
      }
    }
    nc.addObserver(forName: AVAudioSession.mediaServicesWereResetNotification, object: nil, queue: .main) { [weak self] _ in
      MainActor.assumeIsolated {
        guard let self else { return }
        self.silentPlayer = nil
        if self.hasActiveOwners && UIApplication.shared.applicationState != .active {
          self.ensureRunningOnMain()
        }
      }
    }
#endif
  }

  func setPipActive(_ active: Bool, ownerId: ObjectIdentifier) {
    lock.lock()
    if active {
      activeOwnerIds.insert(ownerId)
    } else {
      activeOwnerIds.remove(ownerId)
    }
    let keepAlive = !activeOwnerIds.isEmpty
    lock.unlock()

#if canImport(UIKit)
    let applyOnMain: @Sendable () -> Void = {
      MainActor.assumeIsolated {
        if keepAlive && UIApplication.shared.applicationState != .active {
          self.ensureRunningOnMain()
        } else {
          self.stopRunningOnMain()
        }
      }
    }
    if Thread.isMainThread {
      applyOnMain()
    } else {
      DispatchQueue.main.async(execute: applyOnMain)
    }
#endif
  }

#if canImport(UIKit)
  @MainActor
  private func armOrRearmBgTaskOnMain() {
    let previousTask = bgTaskId
    let newTask = UIApplication.shared.beginBackgroundTask(withName: "DvaPipBackgroundKeepAlive") { [weak self] in
      let endExpired: @Sendable () -> Void = {
        MainActor.assumeIsolated {
          guard let self else { return }
          if self.bgTaskId != .invalid {
            let expiredId = self.bgTaskId
            self.bgTaskId = .invalid
            UIApplication.shared.endBackgroundTask(expiredId)
          }
          if self.hasActiveOwners && UIApplication.shared.applicationState != .active {
            self.ensureRunningOnMain()
          }
        }
      }
      if Thread.isMainThread {
        endExpired()
      } else {
        DispatchQueue.main.async(execute: endExpired)
      }
    }
    bgTaskId = newTask
    if previousTask != .invalid {
      UIApplication.shared.endBackgroundTask(previousTask)
    }
  }

  @MainActor
  private func scheduleBgTaskRearmOnMain() {
    rearmGeneration += 1
    let gen = rearmGeneration
    DispatchQueue.main.asyncAfter(deadline: .now() + 20.0) { [weak self] in
      MainActor.assumeIsolated {
        guard let self,
              self.rearmGeneration == gen,
              self.hasActiveOwners,
              UIApplication.shared.applicationState != .active else {
          return
        }
        NotificationCenter.default.post(name: Notification.Name("${DVA_ENSURE_MEDIA_SERVERS_NOTIF}"), object: nil)
        self.ensureRunningOnMain()
      }
    }
  }

  @MainActor
  private func ensureRunningOnMain() {
    guard hasActiveOwners, UIApplication.shared.applicationState != .active else {
      stopRunningOnMain()
      return
    }
    NotificationCenter.default.post(name: Notification.Name("${DVA_ENSURE_MEDIA_SERVERS_NOTIF}"), object: nil)
    armOrRearmBgTaskOnMain()
    scheduleBgTaskRearmOnMain()

    // Keep current .playback session active WITHOUT changing category/options away from .moviePlayback
    let session = AVAudioSession.sharedInstance()
    if session.category != .playback {
      try? session.setCategory(.playback, mode: .moviePlayback, options: [])
    }
    try? session.setActive(true)

    if silentPlayer == nil {
      let wavData = dvaMakePipKeepAliveWavData()
      if let p = try? AVAudioPlayer(data: wavData, fileTypeHint: AVFileType.wav.rawValue) {
        p.volume = 0.005
        p.numberOfLoops = -1
        p.prepareToPlay()
        silentPlayer = p
      }
    }
    if let p = silentPlayer {
      if p.volume < 0.001 {
        p.volume = 0.005
      }
      if !p.isPlaying {
        p.play()
      }
    }
  }

  @MainActor
  private func stopRunningOnMain() {
    rearmGeneration += 1
    if let p = silentPlayer, p.isPlaying {
      p.stop()
    }
    if bgTaskId != .invalid {
      let taskToEnd = bgTaskId
      bgTaskId = .invalid
      UIApplication.shared.endBackgroundTask(taskToEnd)
    }
  }
#endif
}
#endif

public final class VideoView: ExpoView, AVPlayerViewControllerDelegate {`
  );

  updated = updated.replace(
    eventsTarget,
    `  let onPictureInPictureWillStart = EventDispatcher()
  let onPictureInPictureStart = EventDispatcher()
  let onPictureInPictureWillStop = EventDispatcher()
  let onPictureInPictureStop = EventDispatcher()
  let onPictureInPictureRestore = EventDispatcher()`
  );

  updated = updated.replace(
    playerPropTarget,
    `${playerPropTarget}

  #if !os(tvOS) && canImport(Metal)
  private var _contrastOverlayView: DvaVideoContrastOverlayView? = nil

  var contrastEnhance: Bool = false {
    didSet {
      if oldValue != contrastEnhance {
        dvaSyncContrastOverlay()
      }
    }
  }

  var contrastPreset: String = "" {
    didSet {
      if oldValue != contrastPreset {
        dvaSyncContrastOverlay()
      }
    }
  }

  var contrastPrewarm: Bool = false {
    didSet {
      if oldValue != contrastPrewarm {
        dvaSyncContrastOverlay()
      }
    }
  }

  var contrastLowFps: Bool = false {
    didSet {
      if oldValue != contrastLowFps {
        _contrastOverlayView?.isLowFps = contrastLowFps
      }
    }
  }

  private func dvaEnsureContrastOverlay() {
    if _contrastOverlayView == nil, let overlay = DvaVideoContrastOverlayView.makeOverlay() {
      overlay.ownerPlayerViewController = self.playerViewController
      overlay.frame = self.bounds
      overlay.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      self.addSubview(overlay)
      overlay.layoutIfNeeded()
      _contrastOverlayView = overlay
    }
    _contrastOverlayView?.setAVPlayer(self.player?.ref)
  }

  private func dvaSyncContrastOverlay() {
    let trimmed = contrastPreset.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    let validPreset = trimmed != "off" && trimmed != "default"
    let shouldEnable = contrastEnhance && validPreset
    let shouldPrewarm = !shouldEnable && contrastPrewarm && validPreset
    let resolvedPreset = trimmed.isEmpty ? "high" : trimmed
    if (shouldEnable || shouldPrewarm || self.player != nil), _contrastOverlayView == nil {
      dvaEnsureContrastOverlay()
    }
    _contrastOverlayView?.setAVPlayer(self.player?.ref)
    _contrastOverlayView?.isLowFps = contrastLowFps
    if validPreset && (shouldEnable || shouldPrewarm) {
      _contrastOverlayView?.contrastPreset = resolvedPreset
    }
    _contrastOverlayView?.isPrewarmed = shouldPrewarm
    _contrastOverlayView?.isEnabled = shouldEnable
  }
  #elseif !os(tvOS)
  var contrastEnhance: Bool = false
  var contrastPreset: String = ""
  var contrastPrewarm: Bool = false
  var contrastLowFps: Bool = false
  #endif

  #if !os(tvOS)
  private var dvaIsInPip: Bool = false
  private var dvaIsPreparingPip: Bool = false
  private var dvaIsStoppingPip: Bool = false
  private var dvaPipRestoreRequested: Bool = false
  private var dvaPipMinimized: Bool = false
  private var dvaPendingRestoreCompletion: ((Bool) -> Void)? = nil
  private var dvaPendingRestoreGeneration: Int = 0
  private var dvaContrastResumeGen: Int = 0
  private var dvaPipSubCleanupGen: Int = 0
  private weak var dvaAttachedChildController: UIViewController?
  private let dvaPipSubRenderer = DvaPipSubtitleRenderer()
  private weak var dvaObservedAvPlayer: AVPlayer?
  private weak var dvaCachedLegibleItem: AVPlayerItem?
  private var dvaCachedLegibleGroup: AVMediaSelectionGroup?
  private var dvaCurrentItemObs: NSKeyValueObservation?
  private var dvaItemStatusObs: NSKeyValueObservation?
  private var dvaItemTracksObs: NSKeyValueObservation?
  private var dvaLateCueReloadedItemId: ObjectIdentifier?
  private var dvaLastAppliedPipSubKey: String?
  private var dvaLifecycleObservers: [NSObjectProtocol] = []

  var dvaIsPipActiveOrTransitioning: Bool {
    return dvaIsInPip || dvaIsPreparingPip || dvaIsStoppingPip || playerViewController.isInPictureInPicture
  }

  func dvaSetPipMinimized(_ minimized: Bool) {
    dvaPipMinimized = minimized
    if !minimized {
      dvaTryResolvePendingPipRestoreIfReady()
    }
  }

  private var dvaIsReadyForPipRestoreUI: Bool {
    return !dvaPipMinimized && self.window != nil && self.bounds.width > 160 && self.bounds.height > 120
  }

  private func dvaResolvePendingPipRestore(success: Bool) {
    dvaPendingRestoreGeneration += 1
    if let handler = dvaPendingRestoreCompletion {
      dvaPendingRestoreCompletion = nil
      handler(success)
    }
  }

  private func dvaTryResolvePendingPipRestoreIfReady() {
    guard dvaPendingRestoreCompletion != nil else { return }
    if dvaIsReadyForPipRestoreUI {
      dvaResolvePendingPipRestore(success: true)
    }
  }

  private func dvaDetachChildViewControllerIfNeeded(_ vc: UIViewController?) {
    guard let vc else { return }
    if vc.parent != nil {
      vc.willMove(toParent: nil)
      vc.removeFromParent()
    }
    if dvaAttachedChildController === vc {
      dvaAttachedChildController = nil
    }
  }

  private func dvaFindParentViewController() -> UIViewController? {
    var responder: UIResponder? = self.next
    while let current = responder {
      if let vc = current as? UIViewController {
        return vc
      }
      responder = current.next
    }
    return self.window?.rootViewController
  }

  private func dvaSyncChildViewControllerAttachment() {
    let currentVC = playerViewController
    if let prevVC = dvaAttachedChildController, prevVC !== currentVC {
      dvaDetachChildViewControllerIfNeeded(prevVC)
    }
    guard self.window != nil else {
      if !dvaIsInPip && !currentVC.isInPictureInPicture && !currentVC.isFullscreen {
        dvaDetachChildViewControllerIfNeeded(currentVC)
      }
      return
    }
    guard let parentVC = dvaFindParentViewController() else {
      return
    }
    if parentVC is UINavigationController || parentVC is UITabBarController {
      return
    }
    guard let parentView = parentVC.viewIfLoaded, self.isDescendant(of: parentView) else {
      return
    }
    if currentVC.parent !== parentVC {
      if currentVC.parent != nil {
        currentVC.willMove(toParent: nil)
        currentVC.removeFromParent()
      }
      parentVC.addChild(currentVC)
      if currentVC.view.superview !== playerViewControllerWrapper.view {
        currentVC.view.frame = playerViewControllerWrapper.view.bounds
        playerViewControllerWrapper.view.addSubview(currentVC.view)
      }
      currentVC.didMove(toParent: parentVC)
    }
    dvaAttachedChildController = currentVC
  }

  var pipSubLang: String = "vi" {
    didSet {
      if oldValue != pipSubLang {
        guard !dvaIsStoppingPip else { return }
        let shouldShow = dvaIsInPip || dvaIsPreparingPip || playerViewController.isInPictureInPicture
        dvaApplyPipSubtitleSelection(enable: shouldShow)
      }
    }
  }
  var pipSubCuesJson: String = "" {
    didSet {
      guard oldValue != pipSubCuesJson else { return }
      dvaPipSubRenderer.load(json: pipSubCuesJson)
      let trimmed = pipSubCuesJson.trimmingCharacters(in: .whitespacesAndNewlines)
      let curItem = self.player?.ref.currentItem
      guard self.allowPictureInPicture || curItem != nil else { return }
      let vpItem = curItem as? VideoPlayerItem
      let currentUrlStr = vpItem?.urlAsset.url.absoluteString ?? vpItem?.videoSource.uri?.absoluteString
      let isExplicitOff = self.pipSubLang.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == "off"
      dvaPersistPipCuesTemp(trimmed, currentUrlStr: currentUrlStr, allowClearActive: isExplicitOff)
      if let vpItem,
         !vpItem.isHls,
         vpItem.status == .readyToPlay,
         vpItem.dvaInjectedSubCuesCount == 0,
         dvaPipSubRenderer.hasCues,
         !isExplicitOff,
         self.allowPictureInPicture,
         !self.dvaIsInPip,
         !self.dvaIsPreparingPip,
         !self.dvaIsStoppingPip,
         !self.playerViewController.isInPictureInPicture,
         UIApplication.shared.applicationState == .active {
        let curSec = self.player?.ref.currentTime().seconds ?? 0.0
        if !curSec.isFinite || curSec < 2.0 {
          let itemId = ObjectIdentifier(vpItem)
          if dvaLateCueReloadedItemId != itemId {
            dvaLateCueReloadedItemId = itemId
            DispatchQueue.main.async { [weak self] in
              guard let self,
                    !self.dvaIsInPip,
                    !self.dvaIsPreparingPip,
                    !self.dvaIsStoppingPip,
                    !self.playerViewController.isInPictureInPicture,
                    UIApplication.shared.applicationState == .active else { return }
              self.player?.reloadCurrentSource()
            }
          }
        }
      }
    }
  }

  private func dvaBeginPipBackgroundGrace() {
    DvaPipBackgroundAudioKeepAlive.shared.setPipActive(true, ownerId: ObjectIdentifier(self))
  }

  private func dvaEndPipBackgroundGrace() {
    DvaPipBackgroundAudioKeepAlive.shared.setPipActive(false, ownerId: ObjectIdentifier(self))
  }

  private func dvaInstallPipLifecycleObserversIfNeeded() {
    guard dvaLifecycleObservers.isEmpty else { return }
    let nc = NotificationCenter.default
    let obsBg = nc.addObserver(
      forName: UIApplication.didEnterBackgroundNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      guard let self else { return }
      if self.dvaIsInPip || self.playerViewController.isInPictureInPicture {
        if let avPlayer = self.player?.ref {
          avPlayer.audiovisualBackgroundPlaybackPolicy = .continuesIfPossible
        }
        NotificationCenter.default.post(name: Notification.Name("${DVA_ENSURE_MEDIA_SERVERS_NOTIF}"), object: nil)
        self.dvaBeginPipBackgroundGrace()
      } else if self.allowPictureInPicture && self.startPictureInPictureAutomatically {
        self.dvaPreparePipForEntry()
      }
    }
    let obsBecome = nc.addObserver(
      forName: UIApplication.didBecomeActiveNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      guard let self else { return }
      self.dvaEndPipBackgroundGrace()
      guard self.dvaIsPreparingPip && !self.dvaIsStoppingPip else { return }
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { [weak self] in
        guard let self else { return }
        if !self.dvaIsInPip && !self.dvaIsStoppingPip && !self.playerViewController.isInPictureInPicture {
          self.dvaIsPreparingPip = false
          self.dvaApplyPipSubtitleSelection(enable: false)
        }
      }
    }
    dvaLifecycleObservers = [obsBg, obsBecome]
  }

  private func dvaRemovePipLifecycleObservers() {
    for obs in dvaLifecycleObservers {
      NotificationCenter.default.removeObserver(obs)
    }
    dvaLifecycleObservers.removeAll()
    dvaEndPipBackgroundGrace()
  }

  private func dvaDetachPipObservers() {
    dvaCurrentItemObs?.invalidate()
    dvaCurrentItemObs = nil
    dvaItemStatusObs?.invalidate()
    dvaItemStatusObs = nil
    dvaItemTracksObs?.invalidate()
    dvaItemTracksObs = nil
    dvaObservedAvPlayer = nil
    dvaCachedLegibleItem = nil
    dvaCachedLegibleGroup = nil
    dvaLateCueReloadedItemId = nil
  }

  private func dvaAttachPipObservers(to avPlayer: AVPlayer?) {
    if dvaObservedAvPlayer === avPlayer {
      dvaObserveCurrentItem(avPlayer?.currentItem)
      return
    }
    dvaDetachPipObservers()
    dvaObservedAvPlayer = avPlayer
    guard let avPlayer else { return }
    dvaObserveCurrentItem(avPlayer.currentItem)
    dvaCurrentItemObs = avPlayer.observe(\\.currentItem, options: [.new]) { [weak self] p, _ in
      DispatchQueue.main.async {
        self?.dvaObserveCurrentItem(p.currentItem)
      }
    }
  }

  private func dvaObserveCurrentItem(_ item: AVPlayerItem?) {
    dvaItemStatusObs?.invalidate()
    dvaItemStatusObs = nil
    dvaItemTracksObs?.invalidate()
    dvaItemTracksObs = nil
    if dvaCachedLegibleItem !== item {
      dvaCachedLegibleItem = nil
      dvaCachedLegibleGroup = nil
    }
    guard let item else { return }
    let activeNow = dvaIsInPip || dvaIsPreparingPip || playerViewController.isInPictureInPicture
    if !dvaIsStoppingPip {
      if item.status == .readyToPlay {
        dvaWarmLegibleGroupAndSync(for: item, enableInPip: activeNow)
      } else {
        dvaSyncItemSubtitleTracks(for: item, activeInPip: activeNow)
      }
    }
    dvaItemStatusObs = item.observe(\\.status, options: [.new]) { [weak self] it, _ in
      if it.status == .readyToPlay {
        DispatchQueue.main.async {
          guard let self, !self.dvaIsStoppingPip else { return }
          let curActive = self.dvaIsInPip || self.dvaIsPreparingPip || self.playerViewController.isInPictureInPicture
          self.dvaWarmLegibleGroupAndSync(for: it, enableInPip: curActive)
        }
      }
    }
    dvaItemTracksObs = item.observe(\\.tracks, options: [.new]) { [weak self] it, _ in
      DispatchQueue.main.async {
        guard let self, !self.dvaIsStoppingPip else { return }
        let curActive = self.dvaIsInPip || self.dvaIsPreparingPip || self.playerViewController.isInPictureInPicture
        self.dvaSyncItemSubtitleTracks(for: it, activeInPip: curActive)
      }
    }
  }

  private func dvaSyncItemSubtitleTracks(for item: AVPlayerItem, activeInPip: Bool) {
    guard !dvaIsStoppingPip else { return }
    let pref = self.pipSubLang.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    let shouldEnable = activeInPip && pref != "off"
    for track in item.tracks {
      if let mType = track.assetTrack?.mediaType,
         mType == .subtitle || mType == .text || mType == .closedCaption {
        if track.isEnabled != shouldEnable {
          track.isEnabled = shouldEnable
        }
      }
    }
    item.textStyleRules = shouldEnable ? dvaBuildPipTextStyleRules() : dvaBuildPipHiddenTextStyleRules()
  }

  private func dvaWarmLegibleGroupAndSync(for item: AVPlayerItem, enableInPip: Bool) {
    guard !dvaIsStoppingPip else { return }
    if dvaCachedLegibleItem === item, dvaCachedLegibleGroup != nil {
      dvaApplyPipSubtitleSelection(enable: enableInPip)
      return
    }
    dvaSyncItemSubtitleTracks(for: item, activeInPip: enableInPip)
    if #available(iOS 15.0, *) {
      Task { @MainActor [weak self, weak item] in
        guard let self, let item, !self.dvaIsStoppingPip else { return }
        let loadedGroup = try? await item.asset.loadMediaSelectionGroup(for: .legible)
        guard self.player?.ref.currentItem === item, !self.dvaIsStoppingPip else { return }
        self.dvaCachedLegibleItem = item
        self.dvaCachedLegibleGroup = loadedGroup
        let curActive = self.dvaIsInPip || self.dvaIsPreparingPip || self.playerViewController.isInPictureInPicture
        self.dvaApplyPipSubtitleSelection(enable: curActive)
      }
    }
  }

  private func dvaNudgePausedFrameIfNeeded(avPlayer: AVPlayer, item: AVPlayerItem) {
    guard avPlayer.rate == 0 else { return }
    let t = item.currentTime()
    guard t.isValid && t.isNumeric else { return }
    avPlayer.seek(to: t, toleranceBefore: .zero, toleranceAfter: .zero)
  }

  private func dvaPreparePipForEntry() {
    guard let avPlayer = self.player?.ref, avPlayer.currentItem != nil else { return }
    avPlayer.audiovisualBackgroundPlaybackPolicy = .continuesIfPossible
    dvaPipSubCleanupGen += 1
    dvaPipRestoreRequested = false
    dvaIsStoppingPip = false
    if !dvaIsInPip {
      dvaIsPreparingPip = true
    }
    NotificationCenter.default.post(name: Notification.Name("${DVA_ENSURE_MEDIA_SERVERS_NOTIF}"), object: nil)
    dvaBeginPipBackgroundGrace()
    let pref = self.pipSubLang.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    guard pref != "off" else { return }
    dvaApplyPipSubtitleSelection(enable: true)
  }

  private func dvaPickBestLegibleOption(
    from options: [AVMediaSelectionOption],
    preferredLang: String
  ) -> AVMediaSelectionOption? {
    let pref = preferredLang.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    if pref.isEmpty || pref == "off" {
      return nil
    }
    for opt in options {
      let localeId = (opt.locale?.identifier ?? "").lowercased()
      let extTag = (opt.extendedLanguageTag ?? "").lowercased()
      let name = opt.displayName.lowercased()
      if pref == "vi" {
        if localeId.hasPrefix("vi") || extTag.hasPrefix("vi") || localeId.hasPrefix("vie") || extTag.hasPrefix("vie") || name.contains("tiếng việt") || name.contains("viet") || name == "vn" {
          return opt
        }
      } else if pref == "en" {
        if localeId.hasPrefix("en") || extTag.hasPrefix("en") || name.contains("english") || name.contains("anh") {
          return opt
        }
      } else if localeId.hasPrefix(pref) || extTag.hasPrefix(pref) || name.contains(pref) {
        return opt
      }
    }
    return options.first
  }

  private func dvaBuildPipTextStyleRules() -> [AVTextStyleRule]? {
    let fg: [NSNumber] = [NSNumber(value: 1.0), NSNumber(value: 1.0), NSNumber(value: 1.0), NSNumber(value: 1.0)]
    let bg: [NSNumber] = [NSNumber(value: 0.65), NSNumber(value: 0.0), NSNumber(value: 0.0), NSNumber(value: 0.0)]
    let attrs: [String: Any] = [
      kCMTextMarkupAttribute_ForegroundColorARGB as String: fg,
      kCMTextMarkupAttribute_BackgroundColorARGB as String: bg,
      kCMTextMarkupAttribute_CharacterEdgeStyle as String: kCMTextMarkupCharacterEdgeStyle_DropShadow as String,
      kCMTextMarkupAttribute_RelativeFontSize as String: NSNumber(value: 115)
    ]
    if let rule = AVTextStyleRule(textMarkupAttributes: attrs) {
      return [rule]
    }
    return nil
  }

  private func dvaBuildPipHiddenTextStyleRules() -> [AVTextStyleRule]? {
    let clear: [NSNumber] = [NSNumber(value: 0.0), NSNumber(value: 0.0), NSNumber(value: 0.0), NSNumber(value: 0.0)]
    let attrs: [String: Any] = [
      kCMTextMarkupAttribute_ForegroundColorARGB as String: clear,
      kCMTextMarkupAttribute_BackgroundColorARGB as String: clear,
      kCMTextMarkupAttribute_CharacterBackgroundColorARGB as String: clear,
      kCMTextMarkupAttribute_CharacterEdgeStyle as String: kCMTextMarkupCharacterEdgeStyle_None as String,
      kCMTextMarkupAttribute_RelativeFontSize as String: NSNumber(value: 0)
    ]
    if let rule = AVTextStyleRule(textMarkupAttributes: attrs) {
      return [rule]
    }
    return nil
  }

  private func dvaDisableNativeSubtitlesHard(avPlayer: AVPlayer, item: AVPlayerItem) {
    let offCriteria = AVPlayerMediaSelectionCriteria(preferredLanguages: [], preferredMediaCharacteristics: [.legible])
    avPlayer.setMediaSelectionCriteria(offCriteria, forMediaCharacteristic: .legible)
    avPlayer.appliesMediaSelectionCriteriaAutomatically = false
    for track in item.tracks {
      if let mType = track.assetTrack?.mediaType,
         mType == .subtitle || mType == .text || mType == .closedCaption {
        if track.isEnabled {
          track.isEnabled = false
        }
      }
    }
    if dvaCachedLegibleItem === item, let cachedGroup = dvaCachedLegibleGroup {
      if item.currentMediaSelection.selectedMediaOption(in: cachedGroup) != nil {
        item.select(nil, in: cachedGroup)
      }
    } else if #available(iOS 15.0, *) {
      Task { @MainActor [weak self, weak item] in
        guard let self,
              let currentAvPlayer = self.player?.ref,
              let currentItem = currentAvPlayer.currentItem,
              currentItem === item,
              !self.dvaIsInPip,
              !self.dvaIsPreparingPip,
              !self.playerViewController.isInPictureInPicture else {
          return
        }
        if let group = try? await currentItem.asset.loadMediaSelectionGroup(for: .legible),
           currentAvPlayer.currentItem === currentItem,
           !self.dvaIsInPip,
           !self.dvaIsPreparingPip,
           !self.playerViewController.isInPictureInPicture,
           currentItem.currentMediaSelection.selectedMediaOption(in: group) != nil {
          currentItem.select(nil, in: group)
        }
      }
    }
  }

  private func dvaApplySelectionGroup(
    _ group: AVMediaSelectionGroup,
    to item: AVPlayerItem,
    avPlayer: AVPlayer,
    enable: Bool
  ) {
    guard !dvaIsStoppingPip else { return }
    let pref = self.pipSubLang.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    let shouldShow = enable && pref != "off"
    dvaSyncItemSubtitleTracks(for: item, activeInPip: shouldShow)

    if !shouldShow {
      let offCriteria = AVPlayerMediaSelectionCriteria(preferredLanguages: [], preferredMediaCharacteristics: [.legible])
      avPlayer.setMediaSelectionCriteria(offCriteria, forMediaCharacteristic: .legible)
      avPlayer.appliesMediaSelectionCriteriaAutomatically = false
      if item.currentMediaSelection.selectedMediaOption(in: group) != nil {
        item.select(nil, in: group)
      }
      return
    }

    let langs = pref == "en" ? ["en", "eng", "en-US", "vi", "vie"] : ["vi", "vie", "vi-VN", "vn", "en", "eng"]
    let onCriteria = AVPlayerMediaSelectionCriteria(preferredLanguages: langs, preferredMediaCharacteristics: [.legible])
    avPlayer.setMediaSelectionCriteria(onCriteria, forMediaCharacteristic: .legible)
    avPlayer.appliesMediaSelectionCriteriaAutomatically = true
    if let chosen = dvaPickBestLegibleOption(from: group.options, preferredLang: pref) {
      if item.currentMediaSelection.selectedMediaOption(in: group) != chosen {
        item.select(chosen, in: group)
      }
    }
  }

  private func dvaApplyPipSubtitleSelection(enable: Bool) {
    guard !dvaIsStoppingPip else { return }
    dvaPipSubRenderer.isPipActive = enable
    guard let avPlayer = self.player?.ref, let item = avPlayer.currentItem else {
      return
    }
    let pref = self.pipSubLang.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    let shouldShow = enable && pref != "off"
    let stateKey = "\\(ObjectIdentifier(item).hashValue):\\(shouldShow ? 1 : 0):\\(pref)"
    if dvaLastAppliedPipSubKey == stateKey {
      return
    }
    dvaLastAppliedPipSubKey = stateKey
    dvaSyncItemSubtitleTracks(for: item, activeInPip: shouldShow)

    if !shouldShow {
      let offCriteria = AVPlayerMediaSelectionCriteria(preferredLanguages: [], preferredMediaCharacteristics: [.legible])
      avPlayer.setMediaSelectionCriteria(offCriteria, forMediaCharacteristic: .legible)
      avPlayer.appliesMediaSelectionCriteriaAutomatically = false
      if dvaCachedLegibleItem === item, let cachedGroup = dvaCachedLegibleGroup {
        if item.currentMediaSelection.selectedMediaOption(in: cachedGroup) != nil {
          item.select(nil, in: cachedGroup)
        }
        return
      }
      if #available(iOS 15.0, *) {
        Task { @MainActor [weak self, weak item] in
          guard let self,
                !self.dvaIsStoppingPip,
                let currentAvPlayer = self.player?.ref,
                let currentItem = currentAvPlayer.currentItem,
                currentItem === item else {
            return
          }
          let group = try? await currentItem.asset.loadMediaSelectionGroup(for: .legible)
          guard currentAvPlayer.currentItem === currentItem, !self.dvaIsStoppingPip else { return }
          self.dvaCachedLegibleItem = currentItem
          self.dvaCachedLegibleGroup = group
          let curShow = self.dvaIsInPip || self.dvaIsPreparingPip || self.playerViewController.isInPictureInPicture
          if !curShow, let group, currentItem.currentMediaSelection.selectedMediaOption(in: group) != nil {
            currentItem.select(nil, in: group)
          }
        }
      }
      return
    }

    let langs = pref == "en" ? ["en", "eng", "en-US", "vi", "vie"] : ["vi", "vie", "vi-VN", "vn", "en", "eng"]
    let onCriteria = AVPlayerMediaSelectionCriteria(preferredLanguages: langs, preferredMediaCharacteristics: [.legible])
    avPlayer.setMediaSelectionCriteria(onCriteria, forMediaCharacteristic: .legible)
    avPlayer.appliesMediaSelectionCriteriaAutomatically = true

    if dvaCachedLegibleItem === item, let cachedGroup = dvaCachedLegibleGroup, !cachedGroup.options.isEmpty {
      dvaApplySelectionGroup(cachedGroup, to: item, avPlayer: avPlayer, enable: true)
      return
    }

    if #available(iOS 15.0, *) {
      Task { @MainActor [weak self, weak item] in
        guard let self,
              !self.dvaIsStoppingPip,
              let currentAvPlayer = self.player?.ref,
              let currentItem = currentAvPlayer.currentItem,
              currentItem === item else {
          return
        }
        let group = try? await currentItem.asset.loadMediaSelectionGroup(for: .legible)
        guard currentAvPlayer.currentItem === currentItem, !self.dvaIsStoppingPip else { return }
        self.dvaCachedLegibleItem = currentItem
        self.dvaCachedLegibleGroup = group
        let curShow = self.dvaIsInPip || self.dvaIsPreparingPip || self.playerViewController.isInPictureInPicture
        if let group, !group.options.isEmpty {
          self.dvaApplySelectionGroup(group, to: currentItem, avPlayer: currentAvPlayer, enable: curShow)
        }
      }
    }
  }

  private func dvaClearPipSubtitleSelectionAfterStop() {
    guard !dvaIsInPip && !dvaIsPreparingPip && !dvaIsStoppingPip && !playerViewController.isInPictureInPicture else {
      return
    }
    dvaPipSubRenderer.isPipActive = false
    guard let avPlayer = self.player?.ref, let item = avPlayer.currentItem else {
      return
    }
    // Hide immediately with alpha=0 rules, then hard-disable muxed tx3g tracks 0.24s later
    // after PiP expand transition finishes so no double subtitles appear and expand stays smooth.
    item.textStyleRules = dvaBuildPipHiddenTextStyleRules()
    dvaPipSubCleanupGen += 1
    let gen = dvaPipSubCleanupGen
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.24) { [weak self, weak item] in
      guard let self,
            self.dvaPipSubCleanupGen == gen,
            !self.dvaIsInPip,
            !self.dvaIsPreparingPip,
            !self.dvaIsStoppingPip,
            !self.playerViewController.isInPictureInPicture,
            let currentAvPlayer = self.player?.ref,
            let currentItem = currentAvPlayer.currentItem,
            currentItem === item else {
        return
      }
      self.dvaDisableNativeSubtitlesHard(avPlayer: currentAvPlayer, item: currentItem)
    }
  }
  #endif`
  );

  updated = updated.replace(
    playerPropTarget,
    `  weak var player: VideoPlayer? {
    didSet {
      if playerViewControllerWrapper.setPlayer(player) {
        removeFirstFrameObserver()
        addFirstFrameObserver()
      }
      #if !os(tvOS)
      dvaSyncChildViewControllerAttachment()
      dvaAttachPipObservers(to: player?.ref)
      #endif
      #if !os(tvOS) && canImport(Metal)
      dvaSyncContrastOverlay()
      #endif
    }
  }`
  );

  updated = updated.replace(
    boundsTarget,
    `  public override var bounds: CGRect {
    didSet {
      playerViewControllerWrapper.view.frame = bounds
      playerViewControllerWrapper.layoutControllerView()
      #if !os(tvOS)
      if self.window != nil && playerViewController.parent == nil {
        dvaSyncChildViewControllerAttachment()
      }
      dvaTryResolvePendingPipRestoreIfReady()
      #endif
      #if !os(tvOS) && canImport(Metal)
      _contrastOverlayView?.frame = bounds
      #endif
    }
  }`
  );

  updated = updated.replace(
    initAddSubviewTarget,
    `${initAddSubviewTarget}
    #if !os(tvOS)
    dvaInstallPipLifecycleObserversIfNeeded()
    #endif
    #if !os(tvOS) && canImport(Metal)
    DispatchQueue.global(qos: .utility).async {
      _ = DvaSharedMetalContext.shared
    }
    #endif`
  );

  updated = updated.replace(
    didMoveToWindowTarget,
    `  public override func didMoveToWindow() {
    super.didMoveToWindow()
    // TV is doing a normal view controller present, so we should not execute
    // this code
    #if !os(tvOS)
    if self.window != nil {
      dvaSyncChildViewControllerAttachment()
      playerViewController.beginAppearanceTransition(true, animated: true)
      playerViewController.endAppearanceTransition()
      dvaTryResolvePendingPipRestoreIfReady()
    } else {
      playerViewController.beginAppearanceTransition(false, animated: true)
      playerViewController.endAppearanceTransition()
      dvaSyncChildViewControllerAttachment()
    }
    #endif
  }`
  );

  updated = updated.replace(
    deinitTarget,
    `  deinit {
    VideoManager.shared.unregister(videoView: self)
    removeFirstFrameObserver()
    #if !os(tvOS)
    if let pendingRestore = dvaPendingRestoreCompletion {
      dvaPendingRestoreCompletion = nil
      pendingRestore(false)
    }
    dvaRemovePipLifecycleObservers()
    dvaDetachPipObservers()
    #endif
    #if !os(tvOS) && canImport(Metal)
    let overlay = _contrastOverlayView
    overlay?.cleanup()
    #endif
  }`
  );

  updated = updated.replace(
    startPipTarget,
    `  func startPictureInPicture() throws {
    #if !os(tvOS)
    dvaPreparePipForEntry()
    #endif
    try playerViewController.startPictureInPicture()
  }`
  );

  updated = updated.replace(
    pipDelegateTarget,
    `  #if !os(tvOS)
  public func playerViewControllerWillStartPictureInPicture(_ playerViewController: AVPlayerViewController) {
    dvaPipSubCleanupGen += 1
    dvaIsStoppingPip = false
    dvaPipRestoreRequested = false
    dvaIsPreparingPip = true
    dvaIsInPip = true
    if let avPlayer = self.player?.ref {
      avPlayer.audiovisualBackgroundPlaybackPolicy = .continuesIfPossible
    }
    NotificationCenter.default.post(name: Notification.Name("${DVA_ENSURE_MEDIA_SERVERS_NOTIF}"), object: nil)
    dvaBeginPipBackgroundGrace()
    #if canImport(Metal)
    dvaContrastResumeGen += 1
    _contrastOverlayView?.isInPictureInPicture = true
    #endif
    dvaApplyPipSubtitleSelection(enable: true)
    onPictureInPictureWillStart()
  }

  public func playerViewController(_ playerViewController: AVPlayerViewController, failedToStartPictureInPictureWithError error: Error) {
    dvaIsInPip = false
    dvaIsPreparingPip = false
    dvaIsStoppingPip = false
    dvaPipRestoreRequested = false
    dvaResolvePendingPipRestore(success: false)
    dvaEndPipBackgroundGrace()
    #if canImport(Metal)
    _contrastOverlayView?.isInPictureInPicture = false
    #endif
    dvaApplyPipSubtitleSelection(enable: false)
  }

  public func playerViewControllerWillStopPictureInPicture(_ playerViewController: AVPlayerViewController) {
    // NEVER mutate AVPlayerItemTrack.isEnabled or item.select(nil) mid-transition here;
    // doing so deadlocks AVKit's PiP -> Inline transition.
    dvaIsStoppingPip = true
    let isUserClosingInBackground = (UIApplication.shared.applicationState != .active) && !dvaPipRestoreRequested
    if isUserClosingInBackground {
      // User tapped X on PiP window from Home Screen / background: pause cleanly so decoder stops spinning
      if let avPlayer = self.player?.ref {
        avPlayer.pause()
        avPlayer.audiovisualBackgroundPlaybackPolicy = .pauses
      }
      dvaEndPipBackgroundGrace()
    } else {
      NotificationCenter.default.post(name: Notification.Name("${DVA_ENSURE_MEDIA_SERVERS_NOTIF}"), object: nil)
      if let avPlayer = self.player?.ref {
        avPlayer.audiovisualBackgroundPlaybackPolicy = .continuesIfPossible
      }
    }
    onPictureInPictureWillStop()
  }

  public func playerViewController(
    _ playerViewController: AVPlayerViewController,
    restoreUserInterfaceForPictureInPictureStopWithCompletionHandler completionHandler: @escaping (Bool) -> Void
  ) {
    dvaPipRestoreRequested = true
    dvaIsStoppingPip = true
    if let avPlayer = self.player?.ref {
      avPlayer.audiovisualBackgroundPlaybackPolicy = .continuesIfPossible
    }
    NotificationCenter.default.post(name: Notification.Name("${DVA_ENSURE_MEDIA_SERVERS_NOTIF}"), object: nil)
    onPictureInPictureRestore()

    if dvaIsReadyForPipRestoreUI {
      completionHandler(true)
      return
    }

    if let staleHandler = dvaPendingRestoreCompletion {
      dvaPendingRestoreCompletion = nil
      staleHandler(false)
    }
    dvaPendingRestoreCompletion = completionHandler
    dvaPendingRestoreGeneration += 1
    let gen = dvaPendingRestoreGeneration
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.18) { [weak self] in
      MainActor.assumeIsolated {
        guard let self, self.dvaPendingRestoreGeneration == gen else { return }
        self.dvaResolvePendingPipRestore(success: true)
      }
    }
  }
  #endif

  public func playerViewControllerDidStartPictureInPicture(_ playerViewController: AVPlayerViewController) {
    #if !os(tvOS)
    dvaPipSubCleanupGen += 1
    dvaIsInPip = true
    dvaIsPreparingPip = false
    dvaIsStoppingPip = false
    dvaBeginPipBackgroundGrace()
    #if canImport(Metal)
    dvaContrastResumeGen += 1
    _contrastOverlayView?.isInPictureInPicture = true
    #endif
    dvaApplyPipSubtitleSelection(enable: true)
    #endif
    onPictureInPictureStart()
  }

  public func playerViewControllerDidStopPictureInPicture(_ playerViewController: AVPlayerViewController) {
    #if !os(tvOS)
    dvaIsInPip = false
    dvaIsPreparingPip = false
    dvaIsStoppingPip = false
    dvaPipRestoreRequested = false
    dvaLastAppliedPipSubKey = nil
    dvaResolvePendingPipRestore(success: true)
    dvaEndPipBackgroundGrace()
    dvaClearPipSubtitleSelectionAfterStop()
    #if canImport(Metal)
    dvaContrastResumeGen += 1
    let resumeGen = dvaContrastResumeGen
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.22) { [weak self] in
      MainActor.assumeIsolated {
        guard let self,
              self.dvaContrastResumeGen == resumeGen,
              !self.dvaIsInPip,
              !self.dvaIsPreparingPip,
              !self.playerViewController.isInPictureInPicture else { return }
        self._contrastOverlayView?.isInPictureInPicture = false
      }
    }
    #endif
    #endif
    onPictureInPictureStop()
  }`
  );

  return updated;
}

function applyExpoOrientationControllerPatch(sourceText) {
  const normalized = String(sourceText || '').replace(/\r\n/g, '\n');
  if (normalized.includes(ORIENTATION_CONTROLLER_PATCH_MARKER)) {
    return normalized;
  }

  const target =
    '  func playerViewControllerDidStartPictureInPicture(_ playerViewController: AVPlayerViewController) {';
  if (!normalized.includes(target)) {
    throw new Error('Could not find playerViewControllerDidStartPictureInPicture anchor in OrientationAVPlayerViewController.swift');
  }

  const restoreAnchor = `    } else {
      completionHandler(false)
    }`;
  if (!normalized.includes(restoreAnchor)) {
    throw new Error('Could not find restoreUserInterface fallback anchor in OrientationAVPlayerViewController.swift');
  }

  let updated = normalized.replace(
    target,
    `  // ${ORIENTATION_CONTROLLER_PATCH_MARKER}
  func playerViewControllerWillStartPictureInPicture(_ playerViewController: AVPlayerViewController) {
    forwardDelegate?.playerViewControllerWillStartPictureInPicture?(playerViewController)
  }

  func playerViewController(
    _ playerViewController: AVPlayerViewController,
    failedToStartPictureInPictureWithError error: Error
  ) {
    isInPictureInPicture = false
    forwardDelegate?.playerViewController?(playerViewController, failedToStartPictureInPictureWithError: error)
  }

  func playerViewControllerWillStopPictureInPicture(_ playerViewController: AVPlayerViewController) {
    forwardDelegate?.playerViewControllerWillStopPictureInPicture?(playerViewController)
  }

${target}`
  );

  updated = updated.replace(
    restoreAnchor,
    `    } else if let forwardDelegate, forwardDelegate.responds(to: #selector(AVPlayerViewControllerDelegate.playerViewController(_:restoreUserInterfaceForPictureInPictureStopWithCompletionHandler:))) {
      forwardDelegate.playerViewController?(playerViewController, restoreUserInterfaceForPictureInPictureStopWithCompletionHandler: completionHandler)
    } else {
      completionHandler(true)
    }`
  );

  return updated;
}

function applyExpoOrientationControllerWrapperPatch(sourceText) {
  const normalized = String(sourceText || '').replace(/\r\n/g, '\n');
  if (normalized.includes(ORIENTATION_WRAPPER_PATCH_MARKER)) {
    return normalized;
  }

  const target = `  func refreshSafeAreaInsets() {
    controller.view.removeFromSuperview()
    view.addSubview(controller.view)
  }`;
  if (!normalized.includes(target)) {
    throw new Error('Could not find refreshSafeAreaInsets anchor in OrientationAVPlayerViewControllerWrapper.swift');
  }

  return normalized.replace(
    target,
    `  // ${ORIENTATION_WRAPPER_PATCH_MARKER}
  func refreshSafeAreaInsets() {
    if controller.view.superview !== view {
      view.addSubview(controller.view)
    }
    controller.view.frame = view.bounds
    controller.view.setNeedsLayout()
    controller.view.layoutIfNeeded()
  }`
  );
}

function applyExpoVideoManagerPatch(sourceText) {
  const normalized = String(sourceText || '').replace(/\r\n/g, '\n');
  if (normalized.includes(VIDEO_MANAGER_PATCH_MARKER)) {
    return normalized;
  }

  const fgTarget = `  func onAppForegrounded() {
    // While the app is backgrounded iOS can release the decode pipeline, leaving items in a
    // \`.failed\` state once we come back.
    reloadPlayers { $0.reloadIfFailed() }
  }`;
  if (!normalized.includes(fgTarget)) {
    throw new Error('Could not find onAppForegrounded anchor in VideoManager.swift');
  }

  const bgTarget = `      if player.staysActiveInBackground == true {
        player.ref.audiovisualBackgroundPlaybackPolicy = .continuesIfPossible
      } else if !videoView.playerViewController.isInPictureInPicture {
        player.ref.audiovisualBackgroundPlaybackPolicy = .pauses
        player.ref.pause()
      }`;
  if (!normalized.includes(bgTarget)) {
    throw new Error('Could not find onAppBackgrounded policy anchor in VideoManager.swift');
  }

  let updated = normalized.replace(
    fgTarget,
    `  func onAppForegrounded() {
    setAppropriateAudioSessionOrWarn()
    reloadPlayers { [weak self] player in
      let isActivePipView = self?.videoViews.allObjects.contains { view in
        #if !os(tvOS)
        return view.player === player && view.dvaIsPipActiveOrTransitioning
        #else
        return view.player === player && view.playerViewController.isInPictureInPicture
        #endif
      } ?? false
      if !isActivePipView {
        player.reloadIfFailed()
      }
    }
  }`
  );

  updated = updated.replace(
    bgTarget,
    `      // ${VIDEO_MANAGER_PATCH_MARKER}
      #if !os(tvOS)
      let pipReady = videoView.allowPictureInPicture || videoView.dvaIsPipActiveOrTransitioning
      #else
      let pipReady = videoView.playerViewController.isInPictureInPicture
      #endif
      if player.staysActiveInBackground == true || pipReady {
        player.ref.audiovisualBackgroundPlaybackPolicy = .continuesIfPossible
      } else {
        player.ref.audiovisualBackgroundPlaybackPolicy = .pauses
        player.ref.pause()
      }`
  );

  return updated;
}

function applyExpoVideoPlayerItemPatch(sourceText) {
  const normalized = String(sourceText || '').replace(/\r\n/g, '\n');
  if (normalized.includes(VIDEO_PLAYER_ITEM_PATCH_MARKER)) {
    return normalized;
  }

  const importTarget = 'import ExpoModulesCore\nimport AVKit';
  if (!normalized.includes(importTarget)) {
    throw new Error('Could not find import anchor in VideoPlayerItem.swift');
  }

  const classPropTarget = '  let isHls: Bool';
  if (!normalized.includes(classPropTarget)) {
    throw new Error('Could not find isHls property anchor in VideoPlayerItem.swift');
  }

  const syncInitAnchor = `    self.videoSource = videoSource

    let asset = VideoAsset(url: url, videoSource: videoSource)
    self.urlAsset = asset
    self.isHls = asset.effectivePlaybackURL.isHLS || asset.effectiveContentType == .hls
    super.init(asset: urlAsset, automaticallyLoadedAssetKeys: nil)`;
  if (!normalized.includes(syncInitAnchor)) {
    throw new Error('Could not find sync init anchor in VideoPlayerItem.swift');
  }

  const asyncInitAnchor = `    guard let url = urlOverride ?? videoSource.uri else {
      return nil
    }
    self.videoSource = videoSource

    let asset = VideoAsset(url: url, videoSource: videoSource)`;
  if (!normalized.includes(asyncInitAnchor)) {
    throw new Error('Could not find async init anchor in VideoPlayerItem.swift');
  }

  const superInitTarget = `    try Task.checkCancellation()
    super.init(asset: urlAsset, automaticallyLoadedAssetKeys: nil)
    try Task.checkCancellation()
    self.createTracksLoadingTask()`;
  if (!normalized.includes(superInitTarget)) {
    throw new Error('Could not find super.init anchor in VideoPlayerItem.swift');
  }

  const deinitTarget = `  deinit {
    tracksLoadingTask?.cancel()
  }`;
  if (!normalized.includes(deinitTarget)) {
    throw new Error('Could not find deinit anchor in VideoPlayerItem.swift');
  }

  let updated = normalized.replace(
    importTarget,
    `// ${VIDEO_PLAYER_ITEM_PATCH_MARKER}
import Foundation
import CoreMedia
import ExpoModulesCore
import AVKit

#if !os(tvOS)
private func dvaReadBigEndianUInt32(_ bytes: [UInt8], offset: Int) -> UInt32 {
  return (UInt32(bytes[offset]) << 24) |
         (UInt32(bytes[offset + 1]) << 16) |
         (UInt32(bytes[offset + 2]) << 8) |
         UInt32(bytes[offset + 3])
}

private func dvaReadBigEndianUInt64(_ bytes: [UInt8], offset: Int) -> UInt64 {
  return (UInt64(bytes[offset]) << 56) |
         (UInt64(bytes[offset + 1]) << 48) |
         (UInt64(bytes[offset + 2]) << 40) |
         (UInt64(bytes[offset + 3]) << 32) |
         (UInt64(bytes[offset + 4]) << 24) |
         (UInt64(bytes[offset + 5]) << 16) |
         (UInt64(bytes[offset + 6]) << 8) |
         UInt64(bytes[offset + 7])
}

private func dvaFindHev1PatchOffsets(in bytes: [UInt8]) -> [Int] {
  let count = bytes.count
  guard count >= 94 else { return [] }
  var offsets: [Int] = []
  var i = 4
  while i + 90 <= count {
    if bytes[i] == 0x68 && bytes[i + 1] == 0x65 && bytes[i + 2] == 0x76 && bytes[i + 3] == 0x31 {
      let zerosOk =
        bytes[i + 4] == 0 && bytes[i + 5] == 0 && bytes[i + 6] == 0 &&
        bytes[i + 7] == 0 && bytes[i + 8] == 0 && bytes[i + 9] == 0
      let dataRefOk = bytes[i + 10] != 0 || bytes[i + 11] != 0
      if zerosOk && dataRefOk {
        let entrySize = Int(dvaReadBigEndianUInt32(bytes, offset: i - 4))
        if entrySize >= 94 && entrySize <= 16384 {
          let entryEnd = min(count, i - 4 + entrySize)
          var childOff = i + 82
          var hasHvcC = false
          while childOff + 8 <= entryEnd {
            if bytes[childOff + 4] == 0x68 &&
               bytes[childOff + 5] == 0x76 &&
               bytes[childOff + 6] == 0x63 &&
               bytes[childOff + 7] == 0x43 {
              hasHvcC = true
              break
            }
            let boxSize = Int(dvaReadBigEndianUInt32(bytes, offset: childOff))
            if boxSize < 8 {
              break
            }
            childOff += boxSize
          }
          if hasHvcC {
            offsets.append(i)
          }
        }
      }
      i += 4
    } else {
      i += 1
    }
  }
  return offsets
}

private func dvaPatchLocalMp4Hev1InPlaceIfNeeded(url: URL) {
  let path = url.path
  guard !path.isEmpty else { return }
  let ext = url.pathExtension.lowercased()
  guard ext == "mp4" || ext == "m4v" || ext == "mov" || ext.isEmpty else { return }
  guard FileManager.default.isWritableFile(atPath: path) else { return }
  guard let attrs = try? FileManager.default.attributesOfItem(atPath: path),
        let sizeNum = attrs[.size] as? NSNumber else { return }
  let fileSize = sizeNum.uint64Value
  guard fileSize >= 128 else { return }

  guard let readHandle = FileHandle(forReadingAtPath: path) else { return }
  var moovStart: UInt64 = 0
  var moovSize: UInt64 = 0
  do {
    var pos: UInt64 = 0
    var boxCount = 0
    while pos + 8 <= fileSize && boxCount < 128 {
      boxCount += 1
      try readHandle.seek(toOffset: pos)
      guard let hdrData = try readHandle.read(upToCount: 16), hdrData.count >= 8 else {
        break
      }
      let hdr = [UInt8](hdrData)
      let size32 = UInt64(dvaReadBigEndianUInt32(hdr, offset: 0))
      var actualSize: UInt64 = size32
      var headerLen: UInt64 = 8
      if size32 == 1 {
        guard hdr.count >= 16 else { break }
        actualSize = dvaReadBigEndianUInt64(hdr, offset: 8)
        headerLen = 16
      } else if size32 == 0 {
        actualSize = fileSize - pos
      }
      guard actualSize >= headerLen, pos + actualSize <= fileSize else {
        break
      }
      if hdr[4] == 0x6D && hdr[5] == 0x6F && hdr[6] == 0x6F && hdr[7] == 0x76 {
        moovStart = pos
        moovSize = actualSize
        break
      }
      pos += actualSize
    }
  } catch {
    try? readHandle.close()
    return
  }

  let maxInspectBytes: UInt64 = 32 * 1024 * 1024
  var scanOffset: UInt64 = 0
  var scanLen: Int = 0
  if moovSize >= 94 && moovSize <= maxInspectBytes {
    scanOffset = moovStart
    scanLen = Int(moovSize)
  } else if moovSize == 0 {
    scanOffset = 0
    scanLen = Int(min(fileSize, UInt64(2 * 1024 * 1024)))
  }

  guard scanLen >= 94 else {
    try? readHandle.close()
    return
  }

  var patchOffsets: [Int] = []
  do {
    try readHandle.seek(toOffset: scanOffset)
    if let chunk = try readHandle.read(upToCount: scanLen), chunk.count >= 94 {
      let bytes = [UInt8](chunk)
      patchOffsets = dvaFindHev1PatchOffsets(in: bytes)
    }
  } catch {
    try? readHandle.close()
    return
  }
  try? readHandle.close()

  guard !patchOffsets.isEmpty else { return }
  guard let writeHandle = FileHandle(forUpdatingAtPath: path) else { return }
  defer { try? writeHandle.close() }
  let vcBytes = Data([0x76, 0x63])
  for relOff in patchOffsets {
    let absOff = scanOffset + UInt64(relOff + 1)
    if absOff + 2 <= fileSize {
      do {
        try writeHandle.seek(toOffset: absOff)
        try writeHandle.write(contentsOf: vcBytes)
      } catch {}
    }
  }
  try? writeHandle.synchronize()
}

private struct DvaTx3gCue: Decodable, Sendable {
  let s: Double
  let e: Double
  let t: String
  let top: Int?
  var isTop: Bool { (top ?? 0) != 0 }
}

private func dvaTx3gFnv1aHex(_ input: String) -> String {
  var h: UInt64 = 14695981039346656037
  for b in input.utf8 {
    h ^= UInt64(b)
    h = h &* 1099511628211
  }
  return String(format: "%016llx", h)
}

private func dvaTx3gIsWatermarkText(_ text: String) -> Bool {
  let lower = text.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
  if lower.isEmpty { return false }
  if !lower.contains("đặng việt anh") { return false }
  return (lower.contains("[") && lower.contains("]")) || lower == "đặng việt anh"
}

private func dvaTx3gRedistributeWatermarks(_ cues: [DvaTx3gCue], durationSec: Double) -> [DvaTx3gCue] {
  if cues.isEmpty { return cues }
  var watermarks: [DvaTx3gCue] = []
  var regulars: [DvaTx3gCue] = []
  var maxRegEnd = 0.0
  for c in cues {
    if dvaTx3gIsWatermarkText(c.t) {
      watermarks.append(c)
    } else {
      regulars.append(c)
      if c.e > maxRegEnd { maxRegEnd = c.e }
    }
  }
  if watermarks.isEmpty { return cues }
  let targetDur = durationSec > 30.0 ? durationSec : (maxRegEnd > 30.0 ? maxRegEnd + 15.0 : 0.0)
  if targetDur <= 30.0 { return cues }
  let exceeds = watermarks.contains { $0.e > targetDur - 1.0 || $0.s >= targetDur - 2.0 }
  if !exceeds { return cues }

  var result: [DvaTx3gCue] = []
  let introDur = min(10.0, max(4.0, targetDur * 0.12))
  result.append(DvaTx3gCue(s: 0.0, e: (introDur * 100.0).rounded() / 100.0, t: watermarks[0].t, top: 1))
  let restCount = watermarks.count - 1
  let usableCount = min(restCount, max(0, Int(floor((targetDur - 18.0) / 12.0))))
  if usableCount > 0 {
    let span = targetDur - 20.0
    let step = span / Double(usableCount)
    for k in 0..<usableCount {
      let center = 14.0 + (Double(k) + 0.5) * step
      let s = (max(12.0, center - 2.0) * 100.0).rounded() / 100.0
      let e = (min(targetDur - 2.0, s + 4.0) * 100.0).rounded() / 100.0
      if e > s + 0.2 {
        result.append(DvaTx3gCue(s: s, e: e, t: watermarks[k + 1].t, top: 1))
      }
    }
  }
  result.append(contentsOf: regulars)
  result.sort { $0.s == $1.s ? $0.e < $1.e : $0.s < $1.s }
  return result
}

private func dvaLoadTx3gCues(urlCandidates: [String], durationSec: Double) -> [DvaTx3gCue] {
  let dir = FileManager.default.temporaryDirectory.appendingPathComponent("dva_pip_cues", isDirectory: true)
  var fileUrls: [URL] = []
  for u in urlCandidates where !u.isEmpty {
    fileUrls.append(dir.appendingPathComponent("\\(dvaTx3gFnv1aHex(u)).json"))
  }
  fileUrls.append(dir.appendingPathComponent("active.json"))

  var chosenData: Data? = nil
  for candidate in fileUrls {
    if let data = try? Data(contentsOf: candidate), !data.isEmpty {
      chosenData = data
      break
    }
  }
  guard let data = chosenData,
        let decoded = try? JSONDecoder().decode([DvaTx3gCue].self, from: data),
        !decoded.isEmpty else {
    return []
  }
  let cleaned = decoded.filter { !$0.t.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && $0.e > $0.s }
  return dvaTx3gRedistributeWatermarks(cleaned, durationSec: durationSec)
}

private func dvaFlattenCuesToContiguousTx3gSegments(_ cues: [DvaTx3gCue], durationSec: Double) -> [(durMs: UInt32, text: String)] {
  guard !cues.isEmpty else { return [] }
  let maxEndSec = max(durationSec, cues.map { $0.e }.max() ?? 0.0)
  let totalMsMax = UInt64(max(1000.0, ceil(maxEndSec * 1000.0)))

  var ptsSet: Set<UInt64> = [0]
  struct CueMs {
    let s: UInt64
    let e: UInt64
    let t: String
    let isTop: Bool
  }
  var cuesMs: [CueMs] = []
  cuesMs.reserveCapacity(cues.count)
  for c in cues {
    let sMs = UInt64(max(0.0, floor(c.s * 1000.0)))
    var eMs = UInt64(max(0.0, ceil(c.e * 1000.0)))
    if eMs <= sMs { eMs = sMs + 250 }
    if sMs >= totalMsMax { continue }
    if eMs > totalMsMax { eMs = totalMsMax }
    ptsSet.insert(sMs)
    ptsSet.insert(eMs)
    cuesMs.append(CueMs(s: sMs, e: eMs, t: c.t, isTop: c.isTop))
  }
  ptsSet.insert(totalMsMax)
  let pts = ptsSet.sorted()
  guard pts.count >= 2 else { return [] }

  var segments: [(durMs: UInt32, text: String)] = []
  segments.reserveCapacity(pts.count)

  for i in 0..<(pts.count - 1) {
    let a = pts[i]
    let b = pts[i + 1]
    guard b > a else { continue }
    let mid = a + (b - a) / 2
    var topLines: [String] = []
    var botLines: [String] = []
    for c in cuesMs {
      if c.s <= mid && mid < c.e {
        if c.isTop || dvaTx3gIsWatermarkText(c.t) {
          topLines.append(c.t)
        } else {
          botLines.append(c.t)
        }
      }
    }
    let combined = (topLines + botLines).joined(separator: "\\n")
    var remaining = b - a
    while remaining > 0 {
      let chunk = min(remaining, UInt64(UInt32.max))
      segments.append((durMs: UInt32(chunk), text: combined))
      remaining -= chunk
    }
  }
  return segments
}

private func dvaBe16(_ v: UInt16) -> Data {
  var x = v.bigEndian
  return Data(bytes: &x, count: 2)
}

private func dvaBe16Signed(_ v: Int16) -> Data {
  return dvaBe16(UInt16(bitPattern: v))
}

private func dvaBe32(_ v: UInt32) -> Data {
  var x = v.bigEndian
  return Data(bytes: &x, count: 4)
}

private func dvaMp4Box(_ fourcc: String, _ payload: Data) -> Data {
  var out = Data(capacity: 8 + payload.count)
  out.append(dvaBe32(UInt32(8 + payload.count)))
  out.append(contentsOf: fourcc.utf8.prefix(4))
  out.append(payload)
  return out
}

private func dvaEncodeIso639Lang(_ code: String) -> UInt16 {
  let chars = Array(code.lowercased().utf8)
  guard chars.count >= 3 else { return 0x55C4 }
  let c1 = UInt16((chars[0] >= 0x61 ? chars[0] - 0x60 : 0) & 0x1F)
  let c2 = UInt16((chars[1] >= 0x61 ? chars[1] - 0x60 : 0) & 0x1F)
  let c3 = UInt16((chars[2] >= 0x61 ? chars[2] - 0x60 : 0) & 0x1F)
  return (c1 << 10) | (c2 << 5) | c3
}

private func dvaTruncateUtf8(_ text: String, maxBytes: Int) -> Data {
  guard let raw = text.data(using: .utf8) else { return Data() }
  if raw.count <= maxBytes { return raw }
  var out = Data()
  for ch in text {
    if let d = String(ch).data(using: .utf8), out.count + d.count <= maxBytes {
      out.append(d)
    } else {
      break
    }
  }
  return out
}

private func dvaBuildTx3gMp4Data(
  segments: [(durMs: UInt32, text: String)],
  langCode: String = "vie",
  videoWidth: Int = 1920,
  videoHeight: Int = 1080
) -> Data {
  let clampedW = max(320, min(7680, videoWidth > 0 ? videoWidth : 1920))
  let clampedH = max(240, min(4320, videoHeight > 0 ? videoHeight : 1080))
  var totalMs: UInt64 = 0
  var mdatPayload = Data()
  var sampleSizes: [UInt32] = []
  sampleSizes.reserveCapacity(segments.count)

  for seg in segments {
    totalMs += UInt64(seg.durMs)
    let txtData = seg.text.isEmpty ? Data() : dvaTruncateUtf8(seg.text, maxBytes: 1024)
    let sampleLen = 2 + txtData.count
    mdatPayload.append(dvaBe16(UInt16(txtData.count)))
    if !txtData.isEmpty {
      mdatPayload.append(txtData)
    }
    sampleSizes.append(UInt32(sampleLen))
  }
  let totalDur32 = UInt32(min(totalMs, UInt64(UInt32.max)))

  // ftyp
  var ftypBody = Data()
  ftypBody.append(contentsOf: "isom".utf8)
  ftypBody.append(dvaBe32(0x00000200))
  ftypBody.append(contentsOf: "isomiso2mp41".utf8)
  let ftypBox = dvaMp4Box("ftyp", ftypBody)

  let chunkOffset = UInt32(ftypBox.count + 8)
  let mdatBox = dvaMp4Box("mdat", mdatPayload)

  // mvhd (version 0, 100 bytes payload)
  var mvhdBody = Data()
  mvhdBody.append(contentsOf: [0, 0, 0, 0]) // version + flags
  mvhdBody.append(dvaBe32(0)) // creation
  mvhdBody.append(dvaBe32(0)) // mod
  mvhdBody.append(dvaBe32(1000)) // timescale
  mvhdBody.append(dvaBe32(totalDur32)) // duration
  mvhdBody.append(dvaBe32(0x00010000)) // rate 1.0
  mvhdBody.append(dvaBe16(0x0100)) // volume 1.0
  mvhdBody.append(Data(count: 10)) // reserved
  let identityMatrix: [UInt32] = [0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000]
  for m in identityMatrix { mvhdBody.append(dvaBe32(m)) }
  mvhdBody.append(Data(count: 24)) // pre_defined
  mvhdBody.append(dvaBe32(2)) // next_track_ID
  let mvhdBox = dvaMp4Box("mvhd", mvhdBody)

  // tkhd (flags=3: enabled | in_movie, alternate_group=2)
  var tkhdBody = Data()
  tkhdBody.append(contentsOf: [0, 0, 0, 3])
  tkhdBody.append(dvaBe32(0))
  tkhdBody.append(dvaBe32(0))
  tkhdBody.append(dvaBe32(1)) // track_ID
  tkhdBody.append(dvaBe32(0)) // reserved
  tkhdBody.append(dvaBe32(totalDur32))
  tkhdBody.append(Data(count: 8)) // reserved
  tkhdBody.append(dvaBe16(0)) // layer
  tkhdBody.append(dvaBe16(2)) // alternate_group
  tkhdBody.append(dvaBe16(0)) // volume
  tkhdBody.append(dvaBe16(0)) // reserved
  for m in identityMatrix { tkhdBody.append(dvaBe32(m)) }
  tkhdBody.append(dvaBe32(UInt32(clampedW) << 16)) // width (16.16 fixed point)
  tkhdBody.append(dvaBe32(UInt32(clampedH) << 16)) // height (16.16 fixed point)
  let tkhdBox = dvaMp4Box("tkhd", tkhdBody)

  // mdhd
  var mdhdBody = Data()
  mdhdBody.append(contentsOf: [0, 0, 0, 0])
  mdhdBody.append(dvaBe32(0))
  mdhdBody.append(dvaBe32(0))
  mdhdBody.append(dvaBe32(1000)) // timescale
  mdhdBody.append(dvaBe32(totalDur32))
  mdhdBody.append(dvaBe16(dvaEncodeIso639Lang(langCode)))
  mdhdBody.append(dvaBe16(0)) // pre_defined
  let mdhdBox = dvaMp4Box("mdhd", mdhdBody)

  // hdlr ('sbtl')
  var hdlrBody = Data()
  hdlrBody.append(contentsOf: [0, 0, 0, 0])
  hdlrBody.append(dvaBe32(0))
  hdlrBody.append(contentsOf: "sbtl".utf8)
  hdlrBody.append(Data(count: 12))
  hdlrBody.append(contentsOf: "SubtitleHandler".utf8)
  hdlrBody.append(0)
  let hdlrBox = dvaMp4Box("hdlr", hdlrBody)

  // nmhd & dinf
  let nmhdBox = dvaMp4Box("nmhd", Data(count: 4))
  let urlBox = dvaMp4Box("url ", Data([0, 0, 0, 1]))
  var drefBody = Data([0, 0, 0, 0])
  drefBody.append(dvaBe32(1))
  drefBody.append(urlBox)
  let dinfBox = dvaMp4Box("dinf", dvaMp4Box("dref", drefBody))

  // stsd -> tx3g -> ftab
  let fontName = Data("Sans-Serif".utf8)
  var ftabBody = Data()
  ftabBody.append(dvaBe16(1)) // entry_count
  ftabBody.append(dvaBe16(1)) // font_ID
  ftabBody.append(UInt8(fontName.count))
  ftabBody.append(fontName)
  let ftabBox = dvaMp4Box("ftab", ftabBody)

  let boxTop = Int16(max(0, Int(Double(clampedH) * 0.05)))
  let boxLeft = Int16(max(0, Int(Double(clampedW) * 0.04)))
  let boxBottom = Int16(min(32767, Int(Double(clampedH) * 0.94)))
  let boxRight = Int16(min(32767, Int(Double(clampedW) * 0.96)))
  let scaledFontPx = UInt8(max(20, min(64, Int(Double(clampedH) * 0.044))))

  var tx3gBody = Data()
  tx3gBody.append(Data(count: 6)) // reserved
  tx3gBody.append(dvaBe16(1)) // data_reference_index
  tx3gBody.append(dvaBe32(0)) // displayFlags
  tx3gBody.append(UInt8(1)) // horizontal justification: center
  tx3gBody.append(UInt8(0xFF)) // vertical justification: bottom (-1)
  tx3gBody.append(contentsOf: [0x00, 0x00, 0x00, 0xA8]) // translucent dark background RGBA
  tx3gBody.append(dvaBe16Signed(boxTop))
  tx3gBody.append(dvaBe16Signed(boxLeft))
  tx3gBody.append(dvaBe16Signed(boxBottom))
  tx3gBody.append(dvaBe16Signed(boxRight))
  tx3gBody.append(dvaBe16(0)) // startChar
  tx3gBody.append(dvaBe16(0)) // endChar
  tx3gBody.append(dvaBe16(1)) // fontID
  tx3gBody.append(UInt8(0)) // face
  tx3gBody.append(scaledFontPx) // fontSize
  tx3gBody.append(contentsOf: [0xFF, 0xFF, 0xFF, 0xFF]) // text RGBA white
  tx3gBody.append(ftabBox)
  let tx3gBox = dvaMp4Box("tx3g", tx3gBody)

  var stsdBody = Data([0, 0, 0, 0])
  stsdBody.append(dvaBe32(1))
  stsdBody.append(tx3gBox)
  let stsdBox = dvaMp4Box("stsd", stsdBody)

  // stts
  var sttsBody = Data([0, 0, 0, 0])
  sttsBody.append(dvaBe32(UInt32(segments.count)))
  for seg in segments {
    sttsBody.append(dvaBe32(1))
    sttsBody.append(dvaBe32(seg.durMs))
  }
  let sttsBox = dvaMp4Box("stts", sttsBody)

  // stsc
  var stscBody = Data([0, 0, 0, 0])
  stscBody.append(dvaBe32(1))
  stscBody.append(dvaBe32(1)) // first_chunk
  stscBody.append(dvaBe32(UInt32(segments.count))) // samples_per_chunk
  stscBody.append(dvaBe32(1)) // sample_description_index
  let stscBox = dvaMp4Box("stsc", stscBody)

  // stsz
  var stszBody = Data([0, 0, 0, 0])
  stszBody.append(dvaBe32(0)) // variable size
  stszBody.append(dvaBe32(UInt32(sampleSizes.count)))
  for sz in sampleSizes {
    stszBody.append(dvaBe32(sz))
  }
  let stszBox = dvaMp4Box("stsz", stszBody)

  // stco
  var stcoBody = Data([0, 0, 0, 0])
  stcoBody.append(dvaBe32(1))
  stcoBody.append(dvaBe32(chunkOffset))
  let stcoBox = dvaMp4Box("stco", stcoBody)

  var stblPayload = Data()
  stblPayload.append(stsdBox)
  stblPayload.append(sttsBox)
  stblPayload.append(stscBox)
  stblPayload.append(stszBox)
  stblPayload.append(stcoBox)
  let stblBox = dvaMp4Box("stbl", stblPayload)

  var minfPayload = Data()
  minfPayload.append(nmhdBox)
  minfPayload.append(dinfBox)
  minfPayload.append(stblBox)
  let minfBox = dvaMp4Box("minf", minfPayload)

  var mdiaPayload = Data()
  mdiaPayload.append(mdhdBox)
  mdiaPayload.append(hdlrBox)
  mdiaPayload.append(minfBox)
  let mdiaBox = dvaMp4Box("mdia", mdiaPayload)

  var trakPayload = Data()
  trakPayload.append(tkhdBox)
  trakPayload.append(mdiaBox)
  let trakBox = dvaMp4Box("trak", trakPayload)

  var moovPayload = Data()
  moovPayload.append(mvhdBox)
  moovPayload.append(trakBox)
  let moovBox = dvaMp4Box("moov", moovPayload)

  var out = Data(capacity: ftypBox.count + mdatBox.count + moovBox.count)
  out.append(ftypBox)
  out.append(mdatBox)
  out.append(moovBox)
  return out
}

@VideoLoadingActor
private func dvaMuxSubtitlesIfNeeded(
  baseAsset: VideoAsset,
  sourceUrl: URL,
  videoSourceUri: URL?,
  durationSec: Double
) async -> (asset: AVAsset, tempSubUrl: URL?, cueCount: Int) {
  let candidates = [
    sourceUrl.absoluteString,
    baseAsset.effectivePlaybackURL.absoluteString,
    videoSourceUri?.absoluteString
  ].compactMap { $0 }

  let cues = dvaLoadTx3gCues(urlCandidates: candidates, durationSec: durationSec)
  guard !cues.isEmpty else {
    return (baseAsset, nil, 0)
  }
  let segments = dvaFlattenCuesToContiguousTx3gSegments(cues, durationSec: durationSec)
  guard !segments.isEmpty else {
    return (baseAsset, nil, 0)
  }

  let tx3gDir = FileManager.default.temporaryDirectory.appendingPathComponent("dva_pip_tx3g", isDirectory: true)
  try? FileManager.default.createDirectory(at: tx3gDir, withIntermediateDirectories: true)
  if let existing = try? FileManager.default.contentsOfDirectory(
    at: tx3gDir,
    includingPropertiesForKeys: [.contentModificationDateKey],
    options: .skipsHiddenFiles
  ) {
    let cutoff = Date().addingTimeInterval(-6 * 3600)
    for f in existing {
      if let rv = try? f.resourceValues(forKeys: [.contentModificationDateKey]),
         let mdate = rv.contentModificationDate,
         mdate < cutoff {
        try? FileManager.default.removeItem(at: f)
      }
    }
  }

  let tempUrl = tx3gDir.appendingPathComponent("sub_\\(UUID().uuidString).mp4")
  do {
    let comp = AVMutableComposition()
    let vTracks = try await baseAsset.loadTracks(withMediaType: .video)
    guard let srcVideo = vTracks.first,
          let compVideo = comp.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid) else {
      return (baseAsset, nil, 0)
    }
    let fallbackDur = CMTime(seconds: max(1.0, durationSec), preferredTimescale: 600)
    let vRange = (try? await srcVideo.load(.timeRange)) ?? CMTimeRange(start: .zero, duration: fallbackDur)
    let vTransform = (try? await srcVideo.load(.preferredTransform)) ?? .identity
    let vNaturalSize = (try? await srcVideo.load(.naturalSize)) ?? CGSize(width: 1920, height: 1080)
    let transformedSize = vNaturalSize.applying(vTransform)
    let effVideoW = Int(abs(transformedSize.width) > 16 ? abs(transformedSize.width).rounded() : 1920)
    let effVideoH = Int(abs(transformedSize.height) > 16 ? abs(transformedSize.height).rounded() : 1080)

    try compVideo.insertTimeRange(vRange, of: srcVideo, at: .zero)
    compVideo.preferredTransform = vTransform
    comp.naturalSize = CGSize(width: effVideoW, height: effVideoH)

    let aTracks = (try? await baseAsset.loadTracks(withMediaType: .audio)) ?? []
    for srcAudio in aTracks {
      if let compAudio = comp.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) {
        let aRange = (try? await srcAudio.load(.timeRange)) ?? vRange
        let maxDur = max(0.0, min(aRange.duration.seconds, vRange.duration.seconds))
        if maxDur > 0.05 {
          let clipped = CMTimeRange(start: aRange.start, duration: CMTime(seconds: maxDur, preferredTimescale: aRange.duration.timescale))
          try? compAudio.insertTimeRange(clipped, of: srcAudio, at: .zero)
        }
      }
    }

    let mp4Data = dvaBuildTx3gMp4Data(
      segments: segments,
      langCode: "vie",
      videoWidth: effVideoW,
      videoHeight: effVideoH
    )
    try mp4Data.write(to: tempUrl, options: .atomic)

    let subAsset = AVURLAsset(url: tempUrl)
    let sTracks = try await subAsset.loadTracks(withMediaType: .subtitle)
    guard let srcSub = sTracks.first,
          let compSub = comp.addMutableTrack(withMediaType: .subtitle, preferredTrackID: kCMPersistentTrackID_Invalid) else {
      try? FileManager.default.removeItem(at: tempUrl)
      return (baseAsset, nil, 0)
    }
    compSub.languageCode = "vie"
    compSub.extendedLanguageTag = "vi"
    compSub.isEnabled = true
    let sRange = try await srcSub.load(.timeRange)
    try compSub.insertTimeRange(sRange, of: srcSub, at: .zero)

    _ = try? await comp.load(.duration, .tracks, .availableMediaCharacteristicsWithMediaSelectionOptions)
    _ = try? await comp.loadMediaSelectionGroup(for: .legible)

    return (comp, tempUrl, cues.count)
  } catch {
    try? FileManager.default.removeItem(at: tempUrl)
    return (baseAsset, nil, 0)
  }
}
#endif`
  );

  updated = updated.replace(
    classPropTarget,
    `${classPropTarget}
  var dvaInjectedSubCuesCount: Int = 0
  private var dvaTempSubAssetUrl: URL? = nil`
  );

  updated = updated.replace(
    syncInitAnchor,
    `    self.videoSource = videoSource
    #if !os(tvOS)
    if url.isFileURL && !url.isHLS {
      dvaPatchLocalMp4Hev1InPlaceIfNeeded(url: url)
    }
    #endif

    let asset = VideoAsset(url: url, videoSource: videoSource)
    self.urlAsset = asset
    self.isHls = asset.effectivePlaybackURL.isHLS || asset.effectiveContentType == .hls
    super.init(asset: urlAsset, automaticallyLoadedAssetKeys: nil)`
  );

  updated = updated.replace(
    asyncInitAnchor,
    `    guard let url = urlOverride ?? videoSource.uri else {
      return nil
    }
    self.videoSource = videoSource
    #if !os(tvOS)
    if url.isFileURL && !url.isHLS {
      dvaPatchLocalMp4Hev1InPlaceIfNeeded(url: url)
    }
    #endif

    let asset = VideoAsset(url: url, videoSource: videoSource)`
  );

  updated = updated.replace(
    superInitTarget,
    `    #if !os(tvOS)
    var effectiveAsset: AVAsset = urlAsset
    if !self.isHls {
      let durSecRaw = (try? await urlAsset.load(.duration))?.seconds ?? 0.0
      let durSec = (durSecRaw.isFinite && durSecRaw > 0.0) ? durSecRaw : 0.0
      let muxResult = await dvaMuxSubtitlesIfNeeded(
        baseAsset: urlAsset,
        sourceUrl: url,
        videoSourceUri: videoSource.uri,
        durationSec: durSec
      )
      effectiveAsset = muxResult.asset
      self.dvaTempSubAssetUrl = muxResult.tempSubUrl
      self.dvaInjectedSubCuesCount = muxResult.cueCount
    }
    if Task.isCancelled, let tmpUrl = self.dvaTempSubAssetUrl {
      try? FileManager.default.removeItem(at: tmpUrl)
      self.dvaTempSubAssetUrl = nil
    }
    try Task.checkCancellation()
    super.init(asset: effectiveAsset, automaticallyLoadedAssetKeys: nil)
    #else
    try Task.checkCancellation()
    super.init(asset: urlAsset, automaticallyLoadedAssetKeys: nil)
    #endif
    try Task.checkCancellation()
    self.createTracksLoadingTask()`
  );

  updated = updated.replace(
    deinitTarget,
    `  deinit {
    tracksLoadingTask?.cancel()
    if let tmpUrl = dvaTempSubAssetUrl {
      try? FileManager.default.removeItem(at: tmpUrl)
    }
  }`
  );

  return updated;
}

function patchNodeModules(projectRoot) {
  const fetchModulePath = path.join(
    projectRoot,
    'node_modules',
    'expo',
    'ios',
    'Expo',
    'Fetch',
    'ExpoFetchModule.swift'
  );
  let fetchModuleChanged = false;
  if (fs.existsSync(fetchModulePath)) {
    const raw = fs.readFileSync(fetchModulePath, 'utf8');
    const patched = applyExpoFetchModulePatch(raw);
    if (patched !== raw.replace(/\r\n/g, '\n')) {
      fs.writeFileSync(fetchModulePath, patched, 'utf8');
      fetchModuleChanged = true;
    }
  }

  const rncWebViewPath = path.join(
    projectRoot,
    'node_modules',
    'react-native-webview',
    'apple',
    'RNCWebViewImpl.m'
  );
  let webViewChanged = false;
  if (fs.existsSync(rncWebViewPath)) {
    const raw = fs.readFileSync(rncWebViewPath, 'utf8');
    const patched = applyRncWebViewPatch(raw);
    if (patched !== raw.replace(/\r\n/g, '\n')) {
      fs.writeFileSync(rncWebViewPath, patched, 'utf8');
      webViewChanged = true;
    }
  }

  const videoModulePath = path.join(
    projectRoot,
    'node_modules',
    'expo-video',
    'ios',
    'VideoModule.swift'
  );
  let videoModuleChanged = false;
  if (fs.existsSync(videoModulePath)) {
    const raw = fs.readFileSync(videoModulePath, 'utf8');
    const patched = applyExpoVideoModulePatch(raw);
    if (patched !== raw.replace(/\r\n/g, '\n')) {
      fs.writeFileSync(videoModulePath, patched, 'utf8');
      videoModuleChanged = true;
    }
  }

  const videoViewPath = path.join(
    projectRoot,
    'node_modules',
    'expo-video',
    'ios',
    'VideoView.swift'
  );
  let videoViewChanged = false;
  if (fs.existsSync(videoViewPath)) {
    const raw = fs.readFileSync(videoViewPath, 'utf8');
    const patched = applyExpoVideoViewPatch(raw);
    if (patched !== raw.replace(/\r\n/g, '\n')) {
      fs.writeFileSync(videoViewPath, patched, 'utf8');
      videoViewChanged = true;
    }
  }

  const orientationCtrlPath = path.join(
    projectRoot,
    'node_modules',
    'expo-video',
    'ios',
    'OrientationAVPlayerViewController.swift'
  );
  let orientationCtrlChanged = false;
  if (fs.existsSync(orientationCtrlPath)) {
    const raw = fs.readFileSync(orientationCtrlPath, 'utf8');
    const patched = applyExpoOrientationControllerPatch(raw);
    if (patched !== raw.replace(/\r\n/g, '\n')) {
      fs.writeFileSync(orientationCtrlPath, patched, 'utf8');
      orientationCtrlChanged = true;
    }
  }

  const orientationWrapperPath = path.join(
    projectRoot,
    'node_modules',
    'expo-video',
    'ios',
    'OrientationAVPlayerViewControllerWrapper.swift'
  );
  let orientationWrapperChanged = false;
  if (fs.existsSync(orientationWrapperPath)) {
    const raw = fs.readFileSync(orientationWrapperPath, 'utf8');
    const patched = applyExpoOrientationControllerWrapperPatch(raw);
    if (patched !== raw.replace(/\r\n/g, '\n')) {
      fs.writeFileSync(orientationWrapperPath, patched, 'utf8');
      orientationWrapperChanged = true;
    }
  }

  const videoManagerPath = path.join(
    projectRoot,
    'node_modules',
    'expo-video',
    'ios',
    'VideoManager.swift'
  );
  let videoManagerChanged = false;
  if (fs.existsSync(videoManagerPath)) {
    const raw = fs.readFileSync(videoManagerPath, 'utf8');
    const patched = applyExpoVideoManagerPatch(raw);
    if (patched !== raw.replace(/\r\n/g, '\n')) {
      fs.writeFileSync(videoManagerPath, patched, 'utf8');
      videoManagerChanged = true;
    }
  }

  const videoPlayerItemPath = path.join(
    projectRoot,
    'node_modules',
    'expo-video',
    'ios',
    'VideoPlayerItem.swift'
  );
  let videoPlayerItemChanged = false;
  if (fs.existsSync(videoPlayerItemPath)) {
    const raw = fs.readFileSync(videoPlayerItemPath, 'utf8');
    const patched = applyExpoVideoPlayerItemPatch(raw);
    if (patched !== raw.replace(/\r\n/g, '\n')) {
      fs.writeFileSync(videoPlayerItemPath, patched, 'utf8');
      videoPlayerItemChanged = true;
    }
  }

  const videoPlayerPath = path.join(
    projectRoot,
    'node_modules',
    'expo-video',
    'ios',
    'VideoPlayer.swift'
  );
  let videoPlayerChanged = false;
  if (fs.existsSync(videoPlayerPath)) {
    const raw = fs.readFileSync(videoPlayerPath, 'utf8');
    const patched = applyExpoVideoPlayerPatch(raw);
    if (patched !== raw.replace(/\r\n/g, '\n')) {
      fs.writeFileSync(videoPlayerPath, patched, 'utf8');
      videoPlayerChanged = true;
    }
  }

  const appDelegatePath = path.join(
    projectRoot,
    'node_modules',
    'expo',
    'ios',
    'Expo',
    'ExpoAppDelegate.swift'
  );
  let appDelegateChanged = false;
  if (fs.existsSync(appDelegatePath)) {
    const raw = fs.readFileSync(appDelegatePath, 'utf8');
    const patched = applyExpoAppDelegatePatch(raw);
    if (patched !== raw.replace(/\r\n/g, '\n')) {
      fs.writeFileSync(appDelegatePath, patched, 'utf8');
      appDelegateChanged = true;
    }
  }

  let expoVideoPrebuildsRemoved = false;
  const expoVideoPrebuildsDir = path.join(projectRoot, 'node_modules', 'expo-video', 'prebuilds');
  if (fs.existsSync(expoVideoPrebuildsDir)) {
    fs.rmSync(expoVideoPrebuildsDir, { recursive: true, force: true });
    expoVideoPrebuildsRemoved = true;
  }

  return { fetchModuleChanged, webViewChanged, videoModuleChanged, videoViewChanged, videoPlayerItemChanged, videoPlayerChanged, orientationCtrlChanged, orientationWrapperChanged, videoManagerChanged, appDelegateChanged, expoVideoPrebuildsRemoved };
}

function applyExpoAppDelegatePatch(source) {
  let content = source.replace(/\r\n/g, '\n');
  if (content.includes('DvaNotificationCenter.shared.registerLaunchHandlers()')) {
    return content;
  }

  const anchor = `  open func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    return ExpoAppDelegateSubscriberManager.application(application, didFinishLaunchingWithOptions: launchOptions)
  }`;

  if (!content.includes(anchor)) {
    throw new Error('Could not find didFinishLaunchingWithOptions anchor in ExpoAppDelegate.swift');
  }

  const replacement = `  open func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
#if os(iOS) && canImport(UserNotifications) && canImport(UIKit)
    DvaNotificationCenter.shared.registerLaunchHandlers()
#endif
    return ExpoAppDelegateSubscriberManager.application(application, didFinishLaunchingWithOptions: launchOptions)
  }`;

  return content.replace(anchor, replacement);
}

function applyExpoVideoPlayerPatch(source) {
  let content = source.replace(/\r\n/g, '\n');
  if (content.includes(VIDEO_PLAYER_AUDIO_PATCH_MARKER)) {
    return content;
  }

  const importAnchor = 'import AVFoundation\nimport MediaPlayer\nimport ExpoModulesCore';
  if (!content.includes(importAnchor)) {
    throw new Error('Could not find import anchor in VideoPlayer.swift');
  }

  const preservesAnchor = `  var preservesPitch = true {
    didSet {
      ref.currentItem?.audioTimePitchAlgorithm = preservesPitch ? .spectral : .varispeed
    }
  }`;
  if (!content.includes(preservesAnchor)) {
    throw new Error('Could not find preservesPitch anchor in VideoPlayer.swift');
  }

  const volumeAnchor = `  var volume: Float = 1.0 {
    didSet {
      if oldValue != volume {
        let payload = VolumeChangedEventPayload(volume: volume, oldVolume: oldValue)
        safeEmit(event: "volumeChange", payload: payload)
      }
      ref.volume = volume
    }
  }`;
  if (!content.includes(volumeAnchor)) {
    throw new Error('Could not find volume anchor in VideoPlayer.swift');
  }

  const onVolumeAnchor = `  func onVolumeChanged(player: AVPlayer, oldVolume: Float?, newVolume: Float) {
    volume = newVolume
  }`;
  if (!content.includes(onVolumeAnchor)) {
    throw new Error('Could not find onVolumeChanged anchor in VideoPlayer.swift');
  }

  const onItemChangedAnchor = `  func onItemChanged(player: AVPlayer, oldVideoPlayerItem: VideoPlayerItem?, newVideoPlayerItem: VideoPlayerItem?) {
    let payload = SourceChangedEventPayload(
      source: newVideoPlayerItem?.videoSource,
      oldSource: oldVideoPlayerItem?.videoSource
    )
    safeEmit(event: "sourceChange", payload: payload)
    newVideoPlayerItem?.preferredForwardBufferDuration = bufferOptions.preferredForwardBufferDuration
    newVideoPlayerItem?.preferredMaximumResolution = maxResolution?.toCGSize() ?? .zero
  }`;
  if (!content.includes(onItemChangedAnchor)) {
    throw new Error('Could not find onItemChanged anchor in VideoPlayer.swift');
  }

  const onExternalAnchor = `  func onIsExternalPlaybackActiveChanged(player: AVPlayer, oldIsExternalPlaybackActive: Bool?, newIsExternalPlaybackActive: Bool) {
    let payload = IsExternalPlaybackActiveEventPayload(
      isExternalPlaybackActive: newIsExternalPlaybackActive,
      oldIsExternalPlaybackActive: oldIsExternalPlaybackActive
    )
    safeEmit(event: "isExternalPlaybackActiveChange", payload: payload)
  }`;
  if (!content.includes(onExternalAnchor)) {
    throw new Error('Could not find onIsExternalPlaybackActiveChanged anchor in VideoPlayer.swift');
  }

  const clearItemAnchor = `  private func clearCurrentItem() {
    videoSourceLoader.cancelCurrentTask()`;
  if (!content.includes(clearItemAnchor)) {
    throw new Error('Could not find clearCurrentItem anchor in VideoPlayer.swift');
  }

  const releasePlayerAnchor = `    observer?.notifyPlayerDeinit(player: self)
    observer?.cleanup()`;
  if (!content.includes(releasePlayerAnchor)) {
    throw new Error('Could not find releasePlayer anchor in VideoPlayer.swift');
  }

  content = content.replace(
    importAnchor,
    () => `// ${VIDEO_PLAYER_AUDIO_PATCH_MARKER}
import Foundation
${importAnchor}
${DVA_AUDIO_DSP_SWIFT}`
  );

  const preservesReplacement = `  internal var dvaUserVolume: Float = 1.0
  private var dvaHlsAudioOverride: Bool = false
  private var dvaHlsAudioOverrideMix: Float = 0.0
  #if !os(tvOS)
  private var _dvaAudioController: DvaPlayerAudioController? = nil

  internal func dvaSetHlsAudioOverrideMix(_ mix: Float) {
    let clamped = max(0.0, min(1.0, mix))
    if abs(dvaHlsAudioOverrideMix - clamped) < 0.001 && dvaHlsAudioOverride == (clamped > 0.001) {
      return
    }
    dvaHlsAudioOverrideMix = clamped
    dvaHlsAudioOverride = (clamped > 0.001)
    ref.volume = dvaUserVolume * (1.0 - clamped)
  }

  internal func dvaSetHlsAudioOverride(_ active: Bool) {
    dvaSetHlsAudioOverrideMix(active ? 1.0 : 0.0)
  }

  func setDvaAudioConfig(_ configJson: String) {
    if _dvaAudioController == nil {
      let parsed = DvaAudioDspParams.parse(json: configJson)
      if !parsed.enabled && !parsed.preattach { return }
      _dvaAudioController = DvaPlayerAudioController(owner: self)
    }
    _dvaAudioController?.updateConfigJson(configJson)
  }

  func stopDvaAudioEngine() {
    _dvaAudioController?.stopAllAudioHooks()
  }

  func getDvaAudioState() -> [String: Any] {
    if let ctrl = _dvaAudioController {
      return ctrl.snapshotState()
    }
    return ["active": false, "engineMode": "bypass", "route": DvaAudioOutputRoute.detectCurrent().rawValue, "aiScene": "balanced", "aiActiveModes": [String](), "gainBoostDb": 0.0]
  }
  #endif

  private func dvaPreferredPitchAlgorithm(for item: AVPlayerItem?) -> AVAudioTimePitchAlgorithm {
    guard preservesPitch else {
      return .varispeed
    }
    if let urlAsset = item?.asset as? AVURLAsset {
      let raw = urlAsset.url.absoluteString
      if raw.contains("/dva_tts/") || raw.contains("tts_proxy") {
        return .timeDomain
      }
    }
    return .spectral
  }

  var preservesPitch = true {
    didSet {
      ref.currentItem?.audioTimePitchAlgorithm = dvaPreferredPitchAlgorithm(for: ref.currentItem)
    }
  }`;

  content = content.replace(preservesAnchor, () => preservesReplacement);
  content = content.replace(
    volumeAnchor,
    () => `  var volume: Float = 1.0 {
    didSet {
      if oldValue != volume {
        let payload = VolumeChangedEventPayload(volume: volume, oldVolume: oldValue)
        safeEmit(event: "volumeChange", payload: payload)
      }
      dvaUserVolume = volume
      #if !os(tvOS)
      _dvaAudioController?.syncUserVolume(volume)
      #endif
      ref.volume = dvaUserVolume * (1.0 - dvaHlsAudioOverrideMix)
    }
  }`
  );
  content = content.replace(
    onVolumeAnchor,
    () => `  func onVolumeChanged(player: AVPlayer, oldVolume: Float?, newVolume: Float) {
    if dvaHlsAudioOverride && newVolume < (dvaUserVolume * (1.0 - dvaHlsAudioOverrideMix) + 0.01) {
      return
    }
    volume = newVolume
  }`
  );
  content = content.replace(
    onItemChangedAnchor,
    () => `${onItemChangedAnchor.slice(0, -3)}
    #if !os(tvOS)
    _dvaAudioController?.onItemChanged(newVideoPlayerItem)
    #endif
  }`
  );
  content = content.replace(
    onExternalAnchor,
    () => `${onExternalAnchor.slice(0, -3)}
    #if !os(tvOS)
    _dvaAudioController?.onExternalPlaybackChanged(newIsExternalPlaybackActive)
    #endif
  }`
  );
  content = content.replace(
    clearItemAnchor,
    () => `${clearItemAnchor}
    #if !os(tvOS)
    _dvaAudioController?.stopAllAudioHooks()
    #endif`
  );
  content = content.replace(
    releasePlayerAnchor,
    () => `#if !os(tvOS)
    _dvaAudioController?.cleanup()
    _dvaAudioController = nil
    #endif
${releasePlayerAnchor}`
  );
  content = content.replace(
    'playerItem.audioTimePitchAlgorithm = preservesPitch ? .spectral : .varispeed',
    'playerItem.audioTimePitchAlgorithm = dvaPreferredPitchAlgorithm(for: playerItem)'
  );
  content = content.replace(
    'playerItem.audioTimePitchAlgorithm = self.preservesPitch ? .spectral : .varispeed',
    'playerItem.audioTimePitchAlgorithm = self.dvaPreferredPitchAlgorithm(for: playerItem)'
  );
  return content;
}

/**
 * Configures ExpoFetchModule URLSession and WKWebsiteDataStore proxyConfigurations
 * with an in-app localhost auth-injecting relay (DvaLocalProxyRelay) so HTTP CONNECT
 * proxies with Basic Auth never trigger iOS system password prompt dialogs.
 */
function withIosNativeProxy(config) {
  return withDangerousMod(config, [
    'ios',
    async (modConfig) => {
      patchNodeModules(modConfig.modRequest.projectRoot);
      return modConfig;
    },
  ]);
}

withIosNativeProxy.applyExpoFetchModulePatch = applyExpoFetchModulePatch;
withIosNativeProxy.applyRncWebViewPatch = applyRncWebViewPatch;
withIosNativeProxy.applyExpoVideoModulePatch = applyExpoVideoModulePatch;
withIosNativeProxy.applyExpoVideoViewPatch = applyExpoVideoViewPatch;
withIosNativeProxy.applyExpoVideoPlayerItemPatch = applyExpoVideoPlayerItemPatch;
withIosNativeProxy.applyExpoVideoPlayerPatch = applyExpoVideoPlayerPatch;
withIosNativeProxy.applyExpoOrientationControllerPatch = applyExpoOrientationControllerPatch;
withIosNativeProxy.applyExpoOrientationControllerWrapperPatch = applyExpoOrientationControllerWrapperPatch;
withIosNativeProxy.applyExpoVideoManagerPatch = applyExpoVideoManagerPatch;
withIosNativeProxy.applyExpoAppDelegatePatch = applyExpoAppDelegatePatch;
withIosNativeProxy.patchNodeModules = patchNodeModules;
module.exports = withIosNativeProxy;
