import React, { useContext } from 'react';
import { View, Text, TouchableOpacity, ActivityIndicator } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useSelector, useDispatch } from 'react-redux';
import { useQuery } from '@tanstack/react-query';
import { ThemeContext } from '../theme';

export function OrderScreen() {
  const navigation = useNavigation();
  const route = useRoute();
  const orderId = route.params.orderId;
  const user = useSelector((state) => state.user);
  const dispatch = useDispatch();
  const theme = useContext(ThemeContext);
  const { data, isLoading } = useQuery(['order', orderId], () => fetch('/api/order/' + orderId).then((r) => r.json()));

  if (isLoading) return <ActivityIndicator testID="order-loading" />;

  return (
    <View testID="order-screen">
      <Text testID="order-title">Order {orderId}</Text>
      <Text testID="user-name">{user.name}</Text>
      <TouchableOpacity testID="back-button" onPress={() => navigation.goBack()}>
        <Text>Back</Text>
      </TouchableOpacity>
      <TouchableOpacity testID="reorder-button" onPress={() => dispatch({ type: 'REORDER', orderId })}>
        <Text>Reorder</Text>
      </TouchableOpacity>
    </View>
  );
}
