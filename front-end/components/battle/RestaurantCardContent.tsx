import { Image } from 'expo-image';
import { Text, View } from 'react-native';
import { useEffect, useMemo, useState } from 'react';

import { resolveMediaUrl } from '@/components/battle/media';
import { sharedStyles } from '@/components/battle/styles';
import { CardContentProps } from '@/components/battle/types';

export function RestaurantCardContent({ choice, details }: CardContentProps) {
  const mediaPrimary = useMemo(() => resolveMediaUrl(choice.mediaPrimary), [choice.mediaPrimary]);
  const [imageFailed, setImageFailed] = useState(false);

  const imageKey = useMemo(() => (
    mediaPrimary ? `${choice.itemId}:${mediaPrimary}` : `${choice.itemId}:fallback`
  ), [choice.itemId, mediaPrimary]);

  useEffect(() => {
    setImageFailed(false);
  }, [imageKey]);

  const showFallback = !mediaPrimary || imageFailed;

  if (showFallback) {
    return (
      <View style={sharedStyles.cardFallbackSurface}>
        <Text style={[sharedStyles.cardTitle, sharedStyles.cardFallbackTitle]} numberOfLines={2}>{choice.title}</Text>
        {details.map((line) => (
          <Text key={line} style={[sharedStyles.cardDetail, sharedStyles.cardFallbackDetail]} numberOfLines={1}>{line}</Text>
        ))}
      </View>
    );
  }

  return (
    <>
      <View style={sharedStyles.cardImageWrapper}>
        <Image
          key={imageKey}
          source={{ uri: mediaPrimary }}
          style={sharedStyles.cardImage}
          contentFit="contain"
          // Matches the memory-disk prefetch above. "none" made every render
          // refetch, discarding the preload and paying Google for each view.
          cachePolicy="memory-disk"
          recyclingKey={imageKey}
          transition={0}
          priority="high"
          onError={() => setImageFailed(true)}
        />
      </View>
      <View style={sharedStyles.cardMeta}>
        <Text style={sharedStyles.cardTitle} numberOfLines={2}>{choice.title}</Text>
        {details.length > 0 ? (
          <View style={sharedStyles.cardDetailGroup}>
            {details.map((line) => (
              <Text key={line} style={sharedStyles.cardDetail} numberOfLines={1}>{line}</Text>
            ))}
          </View>
        ) : null}
      </View>
    </>
  );
}
