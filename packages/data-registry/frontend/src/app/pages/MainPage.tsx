import React from 'react';
import { Route, Routes } from 'react-router-dom';
import DataRegistryPage from './DataRegistryPage';
import TableDetailPage from './TableDetailPage';
import CollectionDetailPage from './CollectionDetailPage';
import DataRegistryCoreLoader from './DataRegistryCoreLoader';

const MainPage: React.FC = () => (
  <Routes>
    <Route
      path="collections/:project/:collection"
      element={
        <DataRegistryCoreLoader>
          <CollectionDetailPage />
        </DataRegistryCoreLoader>
      }
    />
    <Route
      path="assets/:assetType/:project/:collection/:name"
      element={
        <DataRegistryCoreLoader>
          <TableDetailPage />
        </DataRegistryCoreLoader>
      }
    />
    <Route
      path="*"
      element={
        <DataRegistryCoreLoader>
          <DataRegistryPage />
        </DataRegistryCoreLoader>
      }
    />
  </Routes>
);

export default MainPage;
