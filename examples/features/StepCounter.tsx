import React, { useState } from 'react';
import { View, Text, TouchableOpacity } from 'react-native';

export function StepCounter({ step = 1, max = 10 }: { step?: number; max?: number }) {
  const [count, setCount] = useState(0);
  const atMax = count >= max;

  return (
    <View testID="step-counter">
      <Text testID="count-value">{count}</Text>
      <TouchableOpacity testID="decrement" onPress={() => setCount((c) => Math.max(0, c - step))}>
        <Text>-</Text>
      </TouchableOpacity>
      <TouchableOpacity testID="increment" onPress={() => setCount((c) => c + step)} disabled={atMax}>
        <Text>+</Text>
      </TouchableOpacity>
      {atMax && <Text testID="max-warning">Maximum reached</Text>}
    </View>
  );
}
