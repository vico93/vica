/*
** caminho: scripts/migrate_memories.js
** últimaMod: 2026-12-22 21:27
** autor: Vico
** colaboração: GPT-6.3 Astra
*/

// The old migration combined facts about the same Discord user across servers.
// Keep the legacy tables intact until their records can be reviewed in their original guild scope.
console.error('A migração de memórias para MCP foi desativada. Os dados antigos foram preservados no SQLite.');
process.exitCode = 1;
