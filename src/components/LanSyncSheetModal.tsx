import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { COLORS } from '../constants/config';
import { useSettings } from '../context/SettingsContext';
import { formatBytes } from '../services/downloadService';
import {
  cancelActiveLanSync,
  connectManualLanPeer,
  fetchPeerSyncDiff,
  getDiscoveredLanPeers,
  getLanStatusSummary,
  getLanSyncProgressSnapshot,
  scanLanPeersNow,
  scheduleSyncFromDesktop,
  scheduleSyncToDesktop,
  subscribeLanPeers,
  subscribeLanSyncProgress,
} from '../services/lanSyncService';
import {
  LanCatalogEntry,
  LanPeerDevice,
  LanSyncProgressState,
  OfflineDownloadItem,
} from '../types/models';
import { GlassSurface } from './GlassSurface';

interface LanSyncOfflineCardProps {
  offlineItems: OfflineDownloadItem[];
}

export function LanSyncOfflineCard({ offlineItems }: LanSyncOfflineCardProps) {
  const [peers, setPeers] = useState<LanPeerDevice[]>(() => getDiscoveredLanPeers());
  const [progress, setProgress] = useState<LanSyncProgressState>(() =>
    getLanSyncProgressSnapshot()
  );
  const [sheetVisible, setSheetVisible] = useState<boolean>(false);

  useEffect(() => {
    const unsubPeers = subscribeLanPeers(setPeers);
    const unsubProg = subscribeLanSyncProgress(setProgress);
    scanLanPeersNow().catch(() => {});
    return () => {
      unsubPeers();
      unsubProg();
    };
  }, []);

  const primaryPeer = peers[0] || null;
  const pct =
    progress.itemBytesTotal > 0
      ? Math.min(100, Math.round((progress.itemBytesDone / progress.itemBytesTotal) * 100))
      : 0;

  return (
    <>
      <TouchableOpacity activeOpacity={0.86} onPress={() => setSheetVisible(true)}>
        <GlassSurface
          radius={18}
          intensity={38}
          style={styles.bannerCard}
          contentStyle={styles.bannerInner}
        >
          <View style={styles.bannerIconWrap}>
            <Ionicons
              name={progress.active ? 'sync' : primaryPeer ? 'desktop-outline' : 'wifi-outline'}
              size={20}
              color={progress.active ? '#34C759' : '#5AC8FA'}
            />
          </View>
          <View style={{ flex: 1 }}>
            <View style={styles.bannerTitleRow}>
              <Text style={styles.bannerTitle} numberOfLines={1}>
                Đồng bộ Phim qua LAN
              </Text>
              <View
                style={[
                  styles.bannerBadge,
                  progress.active
                    ? styles.bannerBadgeActive
                    : primaryPeer
                    ? styles.bannerBadgeReady
                    : styles.bannerBadgeIdle,
                ]}
              >
                <Text style={styles.bannerBadgeText}>
                  {progress.active
                    ? `${Math.min(progress.currentIndex + 1, Math.max(1, progress.totalItems))}/${Math.max(1, progress.totalItems)} • ${pct}%`
                    : primaryPeer
                    ? `${peers.length} thiết bị`
                    : 'Quét LAN'}
                </Text>
              </View>
            </View>
            <Text style={styles.bannerSub} numberOfLines={1}>
              {progress.active
                ? `${progress.currentTitle || progress.statusText}${
                    progress.speedBps > 0 ? ` • ${formatBytes(progress.speedBps)}/s` : ''
                  }`
                : primaryPeer
                ? `${primaryPeer.deviceName} (${primaryPeer.ip}) • ${primaryPeer.itemCount} phim`
                : 'Nhận/Gửi phim tốc độ cao với App DVA Play Desktop cùng Wi-Fi'}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color="rgba(255,255,255,0.6)" />
        </GlassSurface>
      </TouchableOpacity>

      <LanSyncSheetModal
        visible={sheetVisible}
        onClose={() => setSheetVisible(false)}
        offlineItems={offlineItems}
      />
    </>
  );
}

interface LanSyncSheetModalProps {
  visible: boolean;
  onClose: () => void;
  offlineItems: OfflineDownloadItem[];
  initialPeerId?: string | null;
}

type SyncTab = 'push' | 'pull';

function formatEta(etaSec: number): string {
  if (!Number.isFinite(etaSec) || etaSec <= 0) return '--';
  if (etaSec < 60) return `${Math.ceil(etaSec)} giây`;
  const mins = Math.floor(etaSec / 60);
  const secs = Math.round(etaSec % 60);
  return `${mins}p ${secs}s`;
}

export function LanSyncSheetModal({
  visible,
  onClose,
  offlineItems,
  initialPeerId,
}: LanSyncSheetModalProps) {
  const insets = useSafeAreaInsets();
  const { settings, updateSetting } = useSettings();

  const [peers, setPeers] = useState<LanPeerDevice[]>(() => getDiscoveredLanPeers());
  const [progress, setProgress] = useState<LanSyncProgressState>(() =>
    getLanSyncProgressSnapshot()
  );
  const [selectedPeerId, setSelectedPeerId] = useState<string>(initialPeerId || '');
  const [scanning, setScanning] = useState<boolean>(false);
  const [manualInput, setManualInput] = useState<string>('');
  const [connectingManual, setConnectingManual] = useState<boolean>(false);
  const [diffLoading, setDiffLoading] = useState<boolean>(false);
  const [diffError, setDiffError] = useState<string>('');
  const [activeTab, setActiveTab] = useState<SyncTab>('push');
  const [missingOnDesktop, setMissingOnDesktop] = useState<OfflineDownloadItem[]>([]);
  const [missingOnPhone, setMissingOnPhone] = useState<LanCatalogEntry[]>([]);
  const [remoteItems, setRemoteItems] = useState<LanCatalogEntry[]>([]);
  const [selectedPushIds, setSelectedPushIds] = useState<Record<string, boolean>>({});
  const [selectedPullIds, setSelectedPullIds] = useState<Record<string, boolean>>({});

  const statusSummary = useMemo(() => getLanStatusSummary(), [visible, peers.length]);

  useEffect(() => {
    const unsubPeers = subscribeLanPeers(setPeers);
    const unsubProg = subscribeLanSyncProgress(setProgress);
    return () => {
      unsubPeers();
      unsubProg();
    };
  }, []);

  useEffect(() => {
    if (!visible) return;
    setScanning(true);
    scanLanPeersNow()
      .catch(() => [])
      .finally(() => setScanning(false));
  }, [visible]);

  useEffect(() => {
    if (initialPeerId) {
      setSelectedPeerId(initialPeerId);
    }
  }, [initialPeerId]);

  useEffect(() => {
    if (selectedPeerId && peers.some((p) => p.deviceId === selectedPeerId)) {
      return;
    }
    if (peers.length > 0) {
      setSelectedPeerId(peers[0].deviceId);
    } else {
      setSelectedPeerId('');
    }
  }, [peers, selectedPeerId]);

  const selectedPeer = useMemo(
    () => peers.find((p) => p.deviceId === selectedPeerId) || null,
    [peers, selectedPeerId]
  );

  const loadPeerDiff = useCallback(
    async (peer: LanPeerDevice | null) => {
      if (!peer) {
        setMissingOnDesktop([]);
        setMissingOnPhone([]);
        setRemoteItems([]);
        setDiffError('');
        return;
      }
      setDiffLoading(true);
      setDiffError('');
      try {
        const diff = await fetchPeerSyncDiff(peer);
        setMissingOnDesktop(diff.missingOnDesktop);
        setMissingOnPhone(diff.missingOnPhone);
        setRemoteItems(diff.remoteItems);
        const pushSel: Record<string, boolean> = {};
        for (const it of diff.missingOnDesktop) pushSel[it.id] = true;
        setSelectedPushIds(pushSel);
        const pullSel: Record<string, boolean> = {};
        for (const it of diff.missingOnPhone) pullSel[it.id] = true;
        setSelectedPullIds(pullSel);
      } catch (err) {
        setDiffError(
          err instanceof Error && err.message
            ? err.message
            : 'Không thể lấy danh sách phim từ thiết bị đích'
        );
      } finally {
        setDiffLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    if (!visible || !selectedPeer) return;
    void loadPeerDiff(selectedPeer);
  }, [visible, selectedPeer, loadPeerDiff]);

  const handleRescan = async () => {
    setScanning(true);
    try {
      await scanLanPeersNow();
      if (selectedPeer) {
        await loadPeerDiff(selectedPeer);
      }
    } finally {
      setScanning(false);
    }
  };

  const handleManualConnect = async () => {
    const raw = manualInput.trim();
    if (!raw || connectingManual) return;
    setConnectingManual(true);
    setDiffError('');
    try {
      const peer = await connectManualLanPeer(raw);
      setSelectedPeerId(peer.deviceId);
      setManualInput('');
      await loadPeerDiff(peer);
    } catch (err) {
      setDiffError(
        err instanceof Error && err.message
          ? err.message
          : 'Không kết nối được tới địa chỉ IP:Port vừa nhập'
      );
    } finally {
      setConnectingManual(false);
    }
  };

  const localCompletedCount = useMemo(
    () => offlineItems.filter((i) => i.status === 'completed').length,
    [offlineItems]
  );

  const handleSyncAll = async () => {
    if (!selectedPeer || progress.active) return;
    if (activeTab === 'push') {
      if (missingOnDesktop.length === 0) return;
      await scheduleSyncToDesktop(selectedPeer, missingOnDesktop);
    } else {
      if (missingOnPhone.length === 0) return;
      await scheduleSyncFromDesktop(
        selectedPeer,
        missingOnPhone.map((x) => x.id)
      );
    }
    if (selectedPeer) {
      await loadPeerDiff(selectedPeer);
    }
  };

  const handleSyncSelected = async () => {
    if (!selectedPeer || progress.active) return;
    if (activeTab === 'push') {
      const chosen = missingOnDesktop.filter((x) => selectedPushIds[x.id]);
      if (chosen.length === 0) return;
      await scheduleSyncToDesktop(selectedPeer, chosen);
    } else {
      const chosenIds = missingOnPhone
        .filter((x) => selectedPullIds[x.id])
        .map((x) => x.id);
      if (chosenIds.length === 0) return;
      await scheduleSyncFromDesktop(selectedPeer, chosenIds);
    }
    if (selectedPeer) {
      await loadPeerDiff(selectedPeer);
    }
  };

  const selectedCount = useMemo(() => {
    if (activeTab === 'push') {
      return missingOnDesktop.filter((x) => selectedPushIds[x.id]).length;
    }
    return missingOnPhone.filter((x) => selectedPullIds[x.id]).length;
  }, [activeTab, missingOnDesktop, missingOnPhone, selectedPushIds, selectedPullIds]);

  const itemPct = useMemo(() => {
    if (progress.itemBytesTotal <= 0) return 0;
    return Math.min(100, Math.round((progress.itemBytesDone / progress.itemBytesTotal) * 100));
  }, [progress.itemBytesDone, progress.itemBytesTotal]);

  const totalPct = useMemo(() => {
    if (progress.totalBytesExpected <= 0) return 0;
    return Math.min(
      100,
      Math.round((progress.totalBytesDone / progress.totalBytesExpected) * 100)
    );
  }, [progress.totalBytesDone, progress.totalBytesExpected]);

  if (!visible) return null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <View style={styles.overlay}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <GlassSurface
          radius={26}
          intensity={56}
          variant="liquid"
          style={[
            styles.sheetWrap,
            {
              marginTop: Math.max(insets.top + 12, 32),
              marginBottom: Math.max(insets.bottom + 12, 20),
            },
          ]}
          contentStyle={styles.sheetInner}
        >
          {/* Header */}
          <View style={styles.headerRow}>
            <View style={styles.headerTitleWrap}>
              <Ionicons name="wifi" size={20} color="#5AC8FA" />
              <View style={{ flex: 1 }}>
                <Text style={styles.headerTitle}>Đồng bộ Phim qua Mạng LAN</Text>
                <Text style={styles.headerSub} numberOfLines={1}>
                  {statusSummary.deviceName} •{' '}
                  {statusSummary.ips.length > 0
                    ? `${statusSummary.ips[0]}:${statusSummary.port}`
                    : `Cổng ${statusSummary.port}`}{' '}
                  • {localCompletedCount} phim sẵn sàng
                </Text>
              </View>
            </View>
            <TouchableOpacity style={styles.closeBtn} onPress={onClose}>
              <Ionicons name="close" size={20} color="#FFF" />
            </TouchableOpacity>
          </View>

          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
          >
            {/* Auto-sync toggle */}
            <View style={styles.autoRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.autoTitle}>Tự động đồng bộ khi chung Wi-Fi</Text>
                <Text style={styles.autoSub}>
                  Tự gửi tập mới tải lên App DVA Play Desktop khi cùng tài khoản
                </Text>
              </View>
              <Switch
                value={Boolean(settings.lanAutoSyncEnabled)}
                onValueChange={(val) => updateSetting('lanAutoSyncEnabled', val)}
                trackColor={{ false: 'rgba(255,255,255,0.2)', true: '#5AC8FA' }}
                thumbColor="#FFFFFF"
              />
            </View>

            {/* Peer Discovery */}
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>Thiết bị cùng tài khoản ({peers.length})</Text>
              <TouchableOpacity
                style={styles.scanBtn}
                onPress={handleRescan}
                disabled={scanning}
              >
                {scanning ? (
                  <ActivityIndicator size="small" color="#5AC8FA" />
                ) : (
                  <Ionicons name="refresh" size={14} color="#5AC8FA" />
                )}
                <Text style={styles.scanBtnText}>{scanning ? 'Đang quét...' : 'Quét LAN'}</Text>
              </TouchableOpacity>
            </View>

            {peers.length === 0 ? (
              <View style={styles.emptyPeerBox}>
                <Ionicons name="desktop-outline" size={26} color={COLORS.muted} />
                <Text style={styles.emptyPeerTitle}>Chưa thấy thiết bị DVA Play Desktop nào</Text>
                <Text style={styles.emptyPeerSub}>
                  Hãy mở DVA Play trên máy tính, đăng nhập cùng tài khoản và nối chung Wi-Fi, hoặc
                  nhập IP:Cổng thủ công bên dưới.
                </Text>
              </View>
            ) : (
              <View style={{ gap: 8 }}>
                {peers.map((peer) => {
                  const active = peer.deviceId === selectedPeerId;
                  return (
                    <TouchableOpacity
                      key={peer.deviceId}
                      style={[styles.peerCard, active && styles.peerCardActive]}
                      onPress={() => setSelectedPeerId(peer.deviceId)}
                    >
                      <View style={styles.peerIconWrap}>
                        <Ionicons
                          name={peer.platform === 'windows' ? 'desktop' : 'phone-portrait'}
                          size={18}
                          color={active ? '#5AC8FA' : '#FFF'}
                        />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.peerName} numberOfLines={1}>
                          {peer.deviceName}
                        </Text>
                        <Text style={styles.peerMeta} numberOfLines={1}>
                          {peer.ip}:{peer.httpPort} • {peer.itemCount} phim ({formatBytes(peer.totalBytes)})
                        </Text>
                      </View>
                      {active ? (
                        <Ionicons name="checkmark-circle" size={20} color="#5AC8FA" />
                      ) : null}
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}

            {/* Manual IP:Port Fallback */}
            <View style={styles.manualRow}>
              <TextInput
                value={manualInput}
                onChangeText={setManualInput}
                placeholder="Nhập IP:45921 hoặc mã QR LAN..."
                placeholderTextColor="rgba(255,255,255,0.42)"
                autoCapitalize="none"
                autoCorrect={false}
                style={styles.manualInput}
              />
              <TouchableOpacity
                style={[styles.manualBtn, !manualInput.trim() && { opacity: 0.45 }]}
                onPress={handleManualConnect}
                disabled={!manualInput.trim() || connectingManual}
              >
                {connectingManual ? (
                  <ActivityIndicator size="small" color="#FFF" />
                ) : (
                  <Text style={styles.manualBtnText}>Kết nối</Text>
                )}
              </TouchableOpacity>
            </View>

            {diffError ? <Text style={styles.errorText}>{diffError}</Text> : null}

            {/* Active / Latest Transfer Status */}
            {progress.active || progress.queue.length > 0 || progress.error ? (
              <View style={styles.progressBox}>
                <View style={styles.progressTopRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.progressBadge}>
                      {progress.direction === 'desktop_to_ios'
                        ? `Nhận từ ${progress.peerName || 'Desktop'}`
                        : `Gửi tới ${progress.peerName || 'Desktop'}`}
                    </Text>
                    <Text style={styles.progressTitle} numberOfLines={1}>
                      {progress.totalItems > 0
                        ? `[${Math.min(progress.currentIndex + 1, progress.totalItems)}/${progress.totalItems}] `
                        : ''}
                      {progress.currentTitle || progress.statusText}
                    </Text>
                    {progress.currentEpisode ? (
                      <Text style={styles.progressSub} numberOfLines={1}>
                        {progress.currentEpisode}
                        {progress.currentFileName ? ` • ${progress.currentFileName}` : ''}
                      </Text>
                    ) : null}
                  </View>
                  {progress.active ? (
                    <TouchableOpacity style={styles.cancelBtn} onPress={cancelActiveLanSync}>
                      <Text style={styles.cancelBtnText}>Hủy</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>

                <View style={styles.barTrack}>
                  <View style={[styles.barFill, { width: `${itemPct}%` }]} />
                </View>
                <View style={styles.statsRow}>
                  <Text style={styles.statsText}>
                    Tệp: {formatBytes(progress.itemBytesDone)} /{' '}
                    {formatBytes(progress.itemBytesTotal)} ({itemPct}%)
                  </Text>
                  <Text style={styles.statsText}>
                    {progress.speedBps > 0 ? `${formatBytes(progress.speedBps)}/s` : '--'} • Còn{' '}
                    {formatEta(progress.etaSec)}
                  </Text>
                </View>

                {progress.totalBytesExpected > 0 ? (
                  <Text style={styles.totalStatsText}>
                    Tổng tiến trình: {formatBytes(progress.totalBytesDone)} /{' '}
                    {formatBytes(progress.totalBytesExpected)} ({totalPct}%)
                  </Text>
                ) : null}

                {progress.active ? (
                  <View style={styles.bgNotice}>
                    <Ionicons name="shield-checkmark-outline" size={14} color="#34C759" />
                    <Text style={styles.bgNoticeText}>
                      Đã lên lịch truyền ngầm — có thể thoát ra màn hình chính hoặc khóa máy
                    </Text>
                  </View>
                ) : null}

                {progress.error ? <Text style={styles.errorText}>{progress.error}</Text> : null}

                {progress.queue.length > 0 ? (
                  <View style={{ gap: 4, marginTop: 6 }}>
                    {progress.queue.slice(0, 6).map((task) => (
                      <View key={task.id} style={styles.queueItemRow}>
                        <Ionicons
                          name={
                            task.status === 'done'
                              ? 'checkmark-circle'
                              : task.status === 'failed'
                              ? 'alert-circle'
                              : task.status === 'syncing'
                              ? 'sync'
                              : 'time-outline'
                          }
                          size={14}
                          color={
                            task.status === 'done'
                              ? '#34C759'
                              : task.status === 'failed'
                              ? '#FF453A'
                              : task.status === 'syncing'
                              ? '#5AC8FA'
                              : COLORS.muted
                          }
                        />
                        <Text style={styles.queueItemText} numberOfLines={1}>
                          {task.title}
                          {task.episode_title ? ` (${task.episode_title})` : ''}
                        </Text>
                        <Text style={styles.queueItemSize}>{formatBytes(task.size_bytes)}</Text>
                      </View>
                    ))}
                    {progress.queue.length > 6 ? (
                      <Text style={styles.moreQueueText}>
                        +{progress.queue.length - 6} mục khác trong hàng đợi
                      </Text>
                    ) : null}
                  </View>
                ) : null}
              </View>
            ) : null}

            {/* Diff & Picker */}
            {selectedPeer ? (
              <View style={{ gap: 10 }}>
                <View style={styles.tabRow}>
                  <TouchableOpacity
                    style={[styles.tabBtn, activeTab === 'push' && styles.tabBtnActive]}
                    onPress={() => setActiveTab('push')}
                  >
                    <Ionicons
                      name="arrow-up-circle-outline"
                      size={16}
                      color={activeTab === 'push' ? '#FFF' : COLORS.muted}
                    />
                    <Text
                      style={[
                        styles.tabText,
                        activeTab === 'push' && styles.tabTextActive,
                      ]}
                    >
                      Gửi lên PC ({missingOnDesktop.length})
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.tabBtn, activeTab === 'pull' && styles.tabBtnActive]}
                    onPress={() => setActiveTab('pull')}
                  >
                    <Ionicons
                      name="arrow-down-circle-outline"
                      size={16}
                      color={activeTab === 'pull' ? '#FFF' : COLORS.muted}
                    />
                    <Text
                      style={[
                        styles.tabText,
                        activeTab === 'pull' && styles.tabTextActive,
                      ]}
                    >
                      Kéo về iPhone ({missingOnPhone.length})
                    </Text>
                  </TouchableOpacity>
                </View>

                {diffLoading ? (
                  <View style={styles.loadingWrap}>
                    <ActivityIndicator size="small" color="#5AC8FA" />
                    <Text style={styles.loadingText}>Đang đối chiếu kho phim...</Text>
                  </View>
                ) : (
                  <>
                    <View style={styles.actionRow}>
                      <TouchableOpacity
                        style={[
                          styles.primaryActionBtn,
                          (progress.active ||
                            (activeTab === 'push'
                              ? missingOnDesktop.length === 0
                              : missingOnPhone.length === 0)) && { opacity: 0.45 },
                        ]}
                        disabled={
                          progress.active ||
                          (activeTab === 'push'
                            ? missingOnDesktop.length === 0
                            : missingOnPhone.length === 0)
                        }
                        onPress={handleSyncAll}
                      >
                        <Ionicons name="flash" size={15} color="#FFF" />
                        <Text style={styles.primaryActionText}>
                          Đồng bộ tất cả (
                          {activeTab === 'push' ? missingOnDesktop.length : missingOnPhone.length})
                        </Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={[
                          styles.secondaryActionBtn,
                          (progress.active || selectedCount === 0) && { opacity: 0.45 },
                        ]}
                        disabled={progress.active || selectedCount === 0}
                        onPress={handleSyncSelected}
                      >
                        <Text style={styles.secondaryActionText}>
                          Đồng bộ đã chọn ({selectedCount})
                        </Text>
                      </TouchableOpacity>
                    </View>

                    {activeTab === 'push' ? (
                      missingOnDesktop.length === 0 ? (
                        <Text style={styles.emptyDiffText}>
                          Mọi phim đã tải trên iPhone đều đã có trên {selectedPeer.deviceName}.
                        </Text>
                      ) : (
                        <View style={{ gap: 8 }}>
                          {missingOnDesktop.map((item) => {
                            const checked = Boolean(selectedPushIds[item.id]);
                            return (
                              <TouchableOpacity
                                key={item.id}
                                style={styles.diffItemRow}
                                onPress={() =>
                                  setSelectedPushIds((prev) => ({
                                    ...prev,
                                    [item.id]: !prev[item.id],
                                  }))
                                }
                              >
                                <Ionicons
                                  name={checked ? 'checkbox' : 'square-outline'}
                                  size={20}
                                  color={checked ? '#5AC8FA' : COLORS.muted}
                                />
                                <View style={{ flex: 1 }}>
                                  <Text style={styles.diffTitle} numberOfLines={1}>
                                    {item.title}
                                  </Text>
                                  <Text style={styles.diffSub} numberOfLines={1}>
                                    {item.episode_title || 'Bản đầy đủ'} •{' '}
                                    {(item.media_format || 'mp4').toUpperCase()} •{' '}
                                    {formatBytes(item.size_bytes)}
                                  </Text>
                                </View>
                              </TouchableOpacity>
                            );
                          })}
                        </View>
                      )
                    ) : missingOnPhone.length === 0 ? (
                      <Text style={styles.emptyDiffText}>
                        Tất cả {remoteItems.length} phim trên {selectedPeer.deviceName} đều đã có
                        trên iPhone.
                      </Text>
                    ) : (
                      <View style={{ gap: 8 }}>
                        {missingOnPhone.map((item) => {
                          const checked = Boolean(selectedPullIds[item.id]);
                          return (
                            <TouchableOpacity
                              key={item.id}
                              style={styles.diffItemRow}
                              onPress={() =>
                                setSelectedPullIds((prev) => ({
                                  ...prev,
                                  [item.id]: !prev[item.id],
                                }))
                              }
                            >
                              <Ionicons
                                name={checked ? 'checkbox' : 'square-outline'}
                                size={20}
                                color={checked ? '#5AC8FA' : COLORS.muted}
                              />
                              <View style={{ flex: 1 }}>
                                <Text style={styles.diffTitle} numberOfLines={1}>
                                  {item.title}
                                </Text>
                                <Text style={styles.diffSub} numberOfLines={1}>
                                  {item.episode_title || 'Bản đầy đủ'} •{' '}
                                  {(item.media_format || 'mp4').toUpperCase()} •{' '}
                                  {formatBytes(item.size_bytes)}
                                </Text>
                              </View>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                    )}
                  </>
                )}
              </View>
            ) : null}
          </ScrollView>
        </GlassSurface>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.56)',
    justifyContent: 'flex-end',
    paddingHorizontal: 10,
  },
  sheetWrap: {
    maxHeight: '88%',
    width: '100%',
  },
  sheetInner: {
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 16,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 12,
  },
  headerTitleWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  headerTitle: {
    color: '#FFF',
    fontSize: 16,
    fontWeight: '700',
  },
  headerSub: {
    color: COLORS.muted,
    fontSize: 11.5,
    marginTop: 2,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: {
    maxHeight: 540,
  },
  scrollContent: {
    gap: 12,
    paddingBottom: 10,
  },
  autoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  autoTitle: {
    color: '#FFF',
    fontSize: 13.5,
    fontWeight: '600',
  },
  autoSub: {
    color: COLORS.muted,
    fontSize: 11.5,
    marginTop: 2,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionTitle: {
    color: COLORS.textSecondary,
    fontSize: 13,
    fontWeight: '700',
  },
  scanBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 99,
    backgroundColor: 'rgba(90,200,250,0.16)',
  },
  scanBtnText: {
    color: '#5AC8FA',
    fontSize: 12,
    fontWeight: '600',
  },
  emptyPeerBox: {
    alignItems: 'center',
    padding: 16,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
    gap: 6,
  },
  emptyPeerTitle: {
    color: '#FFF',
    fontSize: 13.5,
    fontWeight: '600',
    textAlign: 'center',
  },
  emptyPeerSub: {
    color: COLORS.muted,
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 17,
  },
  peerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 11,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  peerCardActive: {
    backgroundColor: 'rgba(90,200,250,0.16)',
    borderColor: 'rgba(90,200,250,0.55)',
  },
  peerIconWrap: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  peerName: {
    color: '#FFF',
    fontSize: 13.5,
    fontWeight: '700',
  },
  peerMeta: {
    color: COLORS.muted,
    fontSize: 11.5,
    marginTop: 2,
  },
  manualRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  manualInput: {
    flex: 1,
    height: 40,
    borderRadius: 12,
    paddingHorizontal: 12,
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    color: '#FFF',
    fontSize: 13,
  },
  manualBtn: {
    height: 40,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  manualBtnText: {
    color: '#FFF',
    fontSize: 13,
    fontWeight: '700',
  },
  errorText: {
    color: '#FF6961',
    fontSize: 12,
    lineHeight: 16,
  },
  progressBox: {
    borderRadius: 14,
    padding: 12,
    backgroundColor: 'rgba(90,200,250,0.1)',
    borderWidth: 1,
    borderColor: 'rgba(90,200,250,0.32)',
    gap: 6,
  },
  progressTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  progressBadge: {
    color: '#5AC8FA',
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
  },
  progressTitle: {
    color: '#FFF',
    fontSize: 14,
    fontWeight: '700',
    marginTop: 2,
  },
  progressSub: {
    color: COLORS.textSecondary,
    fontSize: 11.5,
    marginTop: 2,
  },
  cancelBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 99,
    backgroundColor: 'rgba(255,69,58,0.22)',
  },
  cancelBtnText: {
    color: '#FF6961',
    fontSize: 12,
    fontWeight: '700',
  },
  barTrack: {
    height: 5,
    borderRadius: 3,
    backgroundColor: 'rgba(255,255,255,0.16)',
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
    backgroundColor: '#5AC8FA',
  },
  statsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
  },
  statsText: {
    color: COLORS.textSecondary,
    fontSize: 11.5,
  },
  totalStatsText: {
    color: COLORS.muted,
    fontSize: 11,
  },
  bgNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingTop: 2,
  },
  bgNoticeText: {
    flex: 1,
    color: '#34C759',
    fontSize: 11.5,
    fontWeight: '600',
  },
  queueItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  queueItemText: {
    flex: 1,
    color: '#FFF',
    fontSize: 12,
  },
  queueItemSize: {
    color: COLORS.muted,
    fontSize: 11,
  },
  moreQueueText: {
    color: COLORS.muted,
    fontSize: 11,
    marginTop: 2,
  },
  tabRow: {
    flexDirection: 'row',
    gap: 8,
  },
  tabBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  tabBtnActive: {
    backgroundColor: 'rgba(90,200,250,0.2)',
    borderColor: 'rgba(90,200,250,0.55)',
  },
  tabText: {
    color: COLORS.muted,
    fontSize: 12.5,
    fontWeight: '600',
  },
  tabTextActive: {
    color: '#FFF',
    fontWeight: '700',
  },
  loadingWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 18,
  },
  loadingText: {
    color: COLORS.muted,
    fontSize: 12.5,
  },
  actionRow: {
    flexDirection: 'row',
    gap: 8,
  },
  primaryActionBtn: {
    flex: 1.15,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: '#0A84FF',
  },
  primaryActionText: {
    color: '#FFF',
    fontSize: 12.5,
    fontWeight: '700',
  },
  secondaryActionBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  secondaryActionText: {
    color: '#FFF',
    fontSize: 12.5,
    fontWeight: '600',
  },
  emptyDiffText: {
    color: COLORS.muted,
    fontSize: 12.5,
    textAlign: 'center',
    paddingVertical: 14,
  },
  diffItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.05)',
  },
  diffTitle: {
    color: '#FFF',
    fontSize: 13,
    fontWeight: '600',
  },
  diffSub: {
    color: COLORS.muted,
    fontSize: 11.5,
    marginTop: 2,
  },
  bannerCard: {
    marginBottom: 2,
  },
  bannerInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingHorizontal: 13,
    paddingVertical: 11,
  },
  bannerIconWrap: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: 'rgba(90,200,250,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bannerTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  bannerTitle: {
    color: '#FFF',
    fontSize: 14,
    fontWeight: '700',
    flexShrink: 1,
  },
  bannerBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 99,
  },
  bannerBadgeReady: {
    backgroundColor: 'rgba(90,200,250,0.2)',
  },
  bannerBadgeActive: {
    backgroundColor: 'rgba(52,199,89,0.24)',
  },
  bannerBadgeIdle: {
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
  bannerBadgeText: {
    color: '#FFF',
    fontSize: 10.5,
    fontWeight: '700',
  },
  bannerSub: {
    color: COLORS.muted,
    fontSize: 12,
    marginTop: 2,
  },
});
