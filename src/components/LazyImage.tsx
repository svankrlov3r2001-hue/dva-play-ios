import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Image,
  ImageProps,
  ImageResizeMode,
  ImageSourcePropType,
  ImageStyle,
  StyleProp,
  StyleSheet,
  View,
  ViewStyle,
} from 'react-native';
import { COLORS } from '../constants/config';
import {
  getCachedImageUriSync,
  isRemoteHttpImageUri,
  resolveOrFetchCachedImageUri,
  subscribeImageCacheKey,
} from '../services/imageCacheService';

const MAX_CACHE_URIS = 400;
const loadedUriCache = new Set<string>();

function rememberLoadedUri(uri: string) {
  if (!uri) return;
  if (loadedUriCache.has(uri)) return;
  if (loadedUriCache.size >= MAX_CACHE_URIS) {
    const oldest = loadedUriCache.values().next().value;
    if (oldest) loadedUriCache.delete(oldest);
  }
  loadedUriCache.add(uri);
}

/**
 * Resolves a remote image URL to its local disk cache URI immediately when cached,
 * downloads missing images in the background, and stays synced with updates.
 */
export function useCachedImageUri(
  uri?: string | null,
  cacheKey?: string,
  enabled = true
): string {
  const raw = (uri || '').trim();
  const initialSync = enabled && raw ? getCachedImageUriSync(raw, cacheKey) : raw;
  const [resolvedUri, setResolvedUri] = useState<string>(initialSync);
  const lastRemoteRef = useRef<string>(raw);

  if (lastRemoteRef.current !== raw) {
    lastRemoteRef.current = raw;
    const syncNext = enabled && raw ? getCachedImageUriSync(raw, cacheKey) : raw;
    if (resolvedUri !== syncNext) {
      setResolvedUri(syncNext);
    }
  }

  useEffect(() => {
    if (!enabled || !raw) {
      setResolvedUri(raw);
      return;
    }

    if (!isRemoteHttpImageUri(raw)) {
      setResolvedUri(raw);
      return;
    }

    let cancelled = false;
    const immediate = getCachedImageUriSync(raw, cacheKey);
    if (immediate !== resolvedUri) {
      setResolvedUri(immediate);
    }

    const unsub = subscribeImageCacheKey(raw, (freshLocalUri) => {
      if (!cancelled && freshLocalUri) {
        rememberLoadedUri(raw);
        rememberLoadedUri(freshLocalUri);
        setResolvedUri(freshLocalUri);
      }
    });

    resolveOrFetchCachedImageUri(raw, cacheKey)
      .then((localOrRemote) => {
        if (cancelled || !localOrRemote) return;
        if (localOrRemote !== raw) {
          rememberLoadedUri(raw);
          rememberLoadedUri(localOrRemote);
        }
        setResolvedUri((prev) => (prev === localOrRemote ? prev : localOrRemote));
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      unsub();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [raw, cacheKey, enabled]);

  return resolvedUri;
}

export interface CachedImageProps extends Omit<ImageProps, 'source'> {
  source?: ImageSourcePropType;
  uri?: string | null;
  cacheKey?: string;
}

/**
 * Drop-in replacement for `<Image>` that caches remote images on disk and
 * renders local cached files immediately on revisit.
 */
export function CachedImage({ source, uri, cacheKey, ...rest }: CachedImageProps) {
  const objectSource =
    source && typeof source === 'object' && !Array.isArray(source) && 'uri' in source
      ? (source as { uri?: string })
      : null;
  const remoteUri = uri ?? objectSource?.uri ?? null;
  const isRemote = Boolean(remoteUri && isRemoteHttpImageUri(remoteUri));
  const resolved = useCachedImageUri(isRemote ? remoteUri : null, cacheKey, isRemote);

  let effectiveSource = source;
  if (isRemote && resolved) {
    effectiveSource = objectSource ? { ...objectSource, uri: resolved } : { uri: resolved };
  }

  return <Image {...rest} source={effectiveSource as ImageSourcePropType} />;
}

interface LazyImageProps {
  uri?: string;
  cacheKey?: string;
  style?: StyleProp<ImageStyle>;
  containerStyle?: StyleProp<ViewStyle>;
  resizeMode?: ImageResizeMode;
  blurRadius?: number;
  enabled?: boolean;
}

export function LazyImage({
  uri,
  cacheKey,
  style,
  containerStyle,
  resizeMode = 'cover',
  blurRadius,
  enabled = true,
}: LazyImageProps) {
  const safeUri = (uri || '').trim();
  const effectiveUri = useCachedImageUri(safeUri, cacheKey, enabled);
  const isCached = Boolean(
    (effectiveUri && (effectiveUri.startsWith('file://') || loadedUriCache.has(effectiveUri))) ||
      (safeUri && loadedUriCache.has(safeUri))
  );
  const opacity = useRef(new Animated.Value(isCached ? 1 : 0)).current;
  const activeUriRef = useRef(safeUri);
  const loadedForCurrentRef = useRef(isCached);
  const hasErrorRef = useRef(false);

  if (activeUriRef.current !== safeUri) {
    activeUriRef.current = safeUri;
    const cachedNow = Boolean(
      (effectiveUri && (effectiveUri.startsWith('file://') || loadedUriCache.has(effectiveUri))) ||
        (safeUri && loadedUriCache.has(safeUri))
    );
    loadedForCurrentRef.current = cachedNow;
    hasErrorRef.current = false;
    opacity.stopAnimation();
    opacity.setValue(cachedNow ? 1 : 0);
  }

  useEffect(() => {
    if (!enabled || !safeUri) {
      loadedForCurrentRef.current = false;
      hasErrorRef.current = false;
      opacity.stopAnimation();
      opacity.setValue(0);
      return;
    }
    if (
      loadedUriCache.has(safeUri) ||
      (effectiveUri && (effectiveUri.startsWith('file://') || loadedUriCache.has(effectiveUri)))
    ) {
      loadedForCurrentRef.current = true;
      opacity.setValue(1);
    }
  }, [enabled, safeUri, effectiveUri, opacity]);

  const handleError = () => {
    hasErrorRef.current = true;
  };

  const handleLoaded = () => {
    if (!safeUri || hasErrorRef.current || loadedForCurrentRef.current) return;
    loadedForCurrentRef.current = true;
    rememberLoadedUri(safeUri);
    if (effectiveUri) rememberLoadedUri(effectiveUri);
    opacity.stopAnimation();
    Animated.timing(opacity, {
      toValue: 1,
      duration: 200,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  };

  const renderUri = effectiveUri || safeUri;

  return (
    <View
      pointerEvents="none"
      style={[styles.placeholder, style as StyleProp<ViewStyle>, containerStyle]}
    >
      {enabled && renderUri ? (
        <Animated.Image
          key={safeUri}
          source={{ uri: renderUri }}
          resizeMode={resizeMode}
          blurRadius={blurRadius}
          onError={handleError}
          onLoad={handleLoaded}
          onLoadEnd={handleLoaded}
          style={[StyleSheet.absoluteFill, { opacity }]}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  placeholder: {
    overflow: 'hidden',
    backgroundColor: COLORS.cardPlaceholder,
  },
});
