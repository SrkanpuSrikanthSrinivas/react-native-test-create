import React from 'react';
import { View, Text, Image } from 'react-native';

interface Props { name: string; role: string; avatarUrl?: string; verified?: boolean; }

export function ProfileCard({ name, role, avatarUrl, verified = false }: Props) {
  return (
    <View testID="profile-card">
      <Image testID="avatar" source={{ uri: avatarUrl }} accessibilityLabel="User avatar" />
      <Text testID="profile-name">{name}</Text>
      <Text testID="profile-role">{role}</Text>
      {verified && <Text testID="verified-badge">✓ Verified</Text>}
    </View>
  );
}
