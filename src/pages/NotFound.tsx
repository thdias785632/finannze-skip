/* 404 Page - Displays when a user attempts to access a non-existent route - translate to the language of the user */
import { useLocation } from 'react-router-dom'
import { useEffect } from 'react'

const NotFound = () => {
  const location = useLocation()

  useEffect(() => {
    console.error('404 Error: User attempted to access non-existent route:', location.pathname)
  }, [location.pathname])

  return (
    <div className="flex min-h-dvh items-center justify-center bg-[#F6F3FB] px-4">
      <div className="text-center">
        <h1 className="text-4xl font-bold mb-4 text-[#1F1235]">404</h1>
        <p className="text-xl text-gray-600 mb-4">Página não encontrada</p>
        <a href="/auth" className="text-[#6639A6] font-semibold underline underline-offset-4">
          Ir para o login
        </a>
      </div>
    </div>
  )
}

export default NotFound
