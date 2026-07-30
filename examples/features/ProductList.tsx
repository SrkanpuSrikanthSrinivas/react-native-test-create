import React, { useState, useEffect } from 'react';
import { View, Text, FlatList, ActivityIndicator, TouchableOpacity } from 'react-native';

interface Product { id: string; name: string; price: number; }

export function ProductList({ onSelect, category }: { onSelect: (p: Product) => void; category: string }) {
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    fetch('/api/products?cat=' + category)
      .then((r) => r.json())
      .then(setProducts)
      .catch(() => setError('Failed to load products'))
      .finally(() => setLoading(false));
  }, [category]);

  if (loading) return <ActivityIndicator testID="products-loading" />;
  if (error) return <Text testID="products-error">{error}</Text>;

  return (
    <View testID="product-list">
      <FlatList
        data={products}
        renderItem={({ item }) => (
          <TouchableOpacity testID={'product-' + item.id} onPress={() => onSelect(item)}>
            <Text>{item.name}</Text>
          </TouchableOpacity>
        )}
      />
    </View>
  );
}
