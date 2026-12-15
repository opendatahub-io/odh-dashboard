import React from 'react';
import { Navigate } from 'react-router-dom';
import { MODELS_PATH } from './routes';

const RedirectToModels: React.FC = () => <Navigate to={MODELS_PATH} replace />;

export default RedirectToModels;
