import React, { useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, Switch } from 'react-native';

export function SettingsForm({ onSave }: { onSave: (name: string) => void }) {
  const [name, setName] = useState('');
  const [notify, setNotify] = useState(false);

  return (
    <View testID="settings-form">
      <Text>Profile Settings</Text>
      <TextInput
        placeholder="Display name"
        value={name}
        onChangeText={setName}
      />
      <Switch value={notify} onValueChange={setNotify} accessibilityLabel="Enable notifications" />
      <TouchableOpacity onPress={() => onSave(name)}>
        <Text>Save Changes</Text>
      </TouchableOpacity>
      <TouchableOpacity testID="cancel-button" onPress={() => setName('')}>
        <Text>Cancel</Text>
      </TouchableOpacity>
    </View>
  );
}
