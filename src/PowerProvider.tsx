import { initialize } from '@pa-client/power-code-sdk/lib/Lifecycle'
import { useEffect, type ReactNode } from 'react'
import { isPowerAppsEnvironment } from './lib/environment'

interface PowerProviderProps {
  children: ReactNode
}

export default function PowerProvider({ children }: PowerProviderProps) {
  useEffect(() => {
    if (!isPowerAppsEnvironment()) {
      console.log('Running locally — using mock data')
      return
    }

    initialize()
      .then(() => console.log('Power Platform SDK initialized successfully'))
      .catch((error) => console.error('Failed to initialize Power Platform SDK:', error))
  }, [])

  return <>{children}</>
}
