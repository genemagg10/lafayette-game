import '@fontsource/fraunces/600.css'
import '@fontsource/outfit/600.css'
import './ui.css'
import './style.css'
import { Game } from './game/Game.ts'

const game = new Game()
void game.start()
