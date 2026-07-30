import React, { useState, useEffect } from 'react';
import { View, Text, TextInput, TouchableOpacity, ActivityIndicator } from 'react-native';

interface LoginScreenProps {
  onLogin: (email: string, password: string) => Promise<void>;
  initialEmail?: string;
  maxAttempts?: number;
}

export function LoginScreen({ onLogin, initialEmail = '', maxAttempts = 3 }: LoginScreenProps) {
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempts, setAttempts] = useState(0);

  useEffect(() => {
    if (attempts >= maxAttempts) {
      setError('Too many attempts. Try again later.');
    }
  }, [attempts, maxAttempts]);

  const isValid = email.includes('@') && password.length >= 8;

  const handleSubmit = async () => {
    if (!isValid) {
      setError('Please enter a valid email and 8+ char password.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      await onLogin(email, password);
    } catch (e) {
      setAttempts((a) => a + 1);
      setError('Login failed. Check your credentials.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <View testID="login-screen">
      <Text accessibilityLabel="login-title">Sign In</Text>
      <TextInput
        testID="email-input"
        accessibilityLabel="Email address"
        value={email}
        onChangeText={setEmail}
        placeholder="Email"
      />
      <TextInput
        testID="password-input"
        accessibilityLabel="Password"
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        placeholder="Password"
      />
      {error && <Text testID="error-message">{error}</Text>}
      <TouchableOpacity
        testID="submit-button"
        accessibilityLabel="Sign in button"
        onPress={handleSubmit}
        disabled={loading || !isValid}
      >
        {loading ? <ActivityIndicator testID="loading-spinner" /> : <Text>Sign In</Text>}
      </TouchableOpacity>
    </View>
  );
}
