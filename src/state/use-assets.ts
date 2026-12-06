import { useEffect, useState } from 'react';
import { onAssetsChanged } from '../platform/asset-store';

export function useAssetEpoch(): number {
  const [epoch, setEpoch] = useState(0);
  useEffect(() => onAssetsChanged(() => setEpoch((e) => e + 1)), []);
  return epoch;
}
