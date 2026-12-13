export const tools = String.raw`
INSERT INTO public.tools (tool_key, description) VALUES
  ('dialogo', 'L''NPC parla con il giocatore e mostra un messaggio'),
  ('dare_oggetto', 'L''NPC consegna un oggetto al giocatore'),
  ('assegna_missione', 'L''NPC assegna una nuova missione o quest al giocatore'),
  ('commercia', 'L''NPC permette di comprare e vendere oggetti'),
  ('teletrasporta', 'L''NPC teletrasporta il giocatore in una posizione specifica'),
  ('apri_interfaccia', 'L''NPC apre un''interfaccia personalizzata (GUI)'),
  ('dare_esperienza', 'L''NPC concede punti esperienza al giocatore'),
  ('cura', 'L''NPC ripristina la salute del giocatore'),
  ('insegna_ricetta', 'L''NPC insegna una nuova ricetta di crafting al giocatore'),
  ('cambia_gamemode', 'L''NPC cambia la modalità di gioco del giocatore'),
  ('applica_effetto', 'L''NPC applica un effetto pozione al giocatore'),
  ('riproduci_suono', 'L''NPC riproduce un suono o una musica'),
  ('esegui_comando', 'L''NPC esegue un comando Minecraft'),
  ('apri_negozio', 'L''NPC apre un negozio con prezzi personalizzati'),
  ('imposta_checkpoint', 'L''NPC imposta un punto di spawn per il giocatore');
`;
