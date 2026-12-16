import { SlashCommandBuilder, type RESTPostAPIChatInputApplicationCommandsJSONBody } from 'discord.js';

export const PRESET_VOICES = [
  { name: 'Aoede (Feminina natural)', value: 'Aoede' },
  { name: 'Puck (Masculina amigável)', value: 'Puck' },
  { name: 'Kore (Feminina clara)', value: 'Kore' },
  { name: 'Charon (Masculina calma)', value: 'Charon' },
  { name: 'Fenrir (Masculina expressiva)', value: 'Fenrir' },
  { name: 'Leda (Feminina jovem)', value: 'Leda' },
] as const;

export const slashCommands: RESTPostAPIChatInputApplicationCommandsJSONBody[] = [
  new SlashCommandBuilder()
    .setName('entrar')
    .setDescription('Entra na sua call de voz para treinar inglês falado com correções ao vivo')
    .addStringOption((opt) =>
      opt
        .setName('nivel')
        .setDescription('Seu nível atual de inglês (padrão: intermediário)')
        .setRequired(false)
        .addChoices(
          { name: 'Iniciante (A1-A2)', value: 'beginner' },
          { name: 'Intermediário (B1-B2)', value: 'intermediate' },
          { name: 'Avançado (C1-C2)', value: 'advanced' }
        )
    )
    .addStringOption((opt) =>
      opt
        .setName('tema')
        .setDescription('Tema da conversa (ex: entrevista de emprego, viagens, dia a dia, tech)')
        .setRequired(false)
        .setMaxLength(150)
    )
    .addStringOption((opt) =>
      opt
        .setName('voz')
        .setDescription('Voz do tutor')
        .setRequired(false)
        .addChoices(...PRESET_VOICES)
    )
    .toJSON(),

  new SlashCommandBuilder()
    .setName('sair')
    .setDescription('Encerra a aula, sai da call e envia um resumo das correções no chat')
    .toJSON(),

  new SlashCommandBuilder()
    .setName('tema')
    .setDescription('Muda o tema da conversa sem sair da call')
    .addStringOption((opt) =>
      opt
        .setName('assunto')
        .setDescription('Novo tema (ex: restaurante, daily standup, aeroporto)')
        .setRequired(true)
        .setMaxLength(150)
    )
    .toJSON(),

  new SlashCommandBuilder()
    .setName('nivel')
    .setDescription('Altera o nível de dificuldade da conversa sem sair da call')
    .addStringOption((opt) =>
      opt
        .setName('valor')
        .setDescription('Nível desejado')
        .setRequired(true)
        .addChoices(
          { name: 'Iniciante (A1-A2)', value: 'beginner' },
          { name: 'Intermediário (B1-B2)', value: 'intermediate' },
          { name: 'Avançado (C1-C2)', value: 'advanced' }
        )
    )
    .toJSON(),

  new SlashCommandBuilder()
    .setName('voz')
    .setDescription('Troca a voz do tutor na sessão atual')
    .addStringOption((opt) =>
      opt
        .setName('nome')
        .setDescription('Escolha uma voz')
        .setRequired(true)
        .addChoices(...PRESET_VOICES)
    )
    .toJSON(),

  new SlashCommandBuilder()
    .setName('resumo')
    .setDescription('Gera um resumo das correções e vocabulário da conversa até agora')
    .toJSON(),
];
