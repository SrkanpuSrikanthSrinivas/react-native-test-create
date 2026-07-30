import React, { useState } from 'react';
import { View, Text, TextInput, TouchableOpacity } from 'react-native';

export function CheckoutForm({ onPay }: { onPay: (data: any) => Promise<void> }) {
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [quantity, setQuantity] = useState('');
  const [zip, setZip] = useState('');
  const [cardCode, setCardCode] = useState('');

  return (
    <View testID="checkout-form">
      <TextInput testID="email-field" keyboardType="email-address" value={email} onChangeText={setEmail} placeholder="Email" />
      <TextInput testID="phone-field" keyboardType="phone-pad" value={phone} onChangeText={setPhone} placeholder="Phone" />
      <TextInput testID="quantity-field" keyboardType="numeric" value={quantity} onChangeText={setQuantity} placeholder="Quantity" />
      <TextInput testID="zip-field" value={zip} onChangeText={setZip} placeholder="ZIP code" />
      <TextInput testID="cvv-field" secureTextEntry value={cardCode} onChangeText={setCardCode} placeholder="CVV" />
      <TouchableOpacity testID="pay-button" onPress={() => onPay({ email, phone })}>
        <Text>Pay</Text>
      </TouchableOpacity>
    </View>
  );
}
