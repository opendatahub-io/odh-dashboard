export type ConnectedAsset = {
  uuid: string;
  name: string;
  display_name: string;
  description?: string;
  owner?: string;
  asset_type: 'table' | 'volume';
  format: string;
  collection: string;
};
