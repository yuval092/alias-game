import { HashRouter, Routes, Route } from 'react-router-dom';
import Home from './ui/Home';
import Room from './ui/Room';

export default function App() {
  return (
    <HashRouter>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/room/:code" element={<Room />} />
      </Routes>
    </HashRouter>
  );
}
