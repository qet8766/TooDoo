import { Navigate, Route, Routes } from 'react-router-dom'
import TooDooOverlay from './pages/Overlay'
import QuickAdd from './pages/QuickAdd'
import { NotetankOverlay, NoteEditor } from './pages/Notetank'
import { UpdateControl } from './components/UpdateControl'

const App = () => (
  <>
    <UpdateControl banner />
    <Routes>
      <Route path="/" element={<Navigate to="/toodoo" replace />} />
      <Route path="/toodoo" element={<TooDooOverlay />} />
      <Route path="/quick-add" element={<QuickAdd />} />
      <Route path="/notetank" element={<NotetankOverlay />} />
      <Route path="/note-editor" element={<NoteEditor />} />
      <Route path="*" element={<Navigate to="/toodoo" replace />} />
    </Routes>
  </>
)

export default App
