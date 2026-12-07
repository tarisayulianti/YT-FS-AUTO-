import React, { createContext, useContext } from 'react';

export interface AuthContextValue {
  gateEnabled: boolean;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{
  value: AuthContextValue;
  children: React.ReactNode;
}> = ({ value, children }) => {
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export function useOptionalAuth(): AuthContextValue | null {
  return useContext(AuthContext);
}
