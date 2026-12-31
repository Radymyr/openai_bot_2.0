import type { BotCommand } from "telegraf/types";

export const dictionary = [
  "зая",
  "малышка",
  "саня",
  "саша",
  "александра",
  "зелень",
];

export const botCommands: BotCommand[] = [
  {
    command: "setbotstyle",
    description: "Задать стиль личного чата с ботом",
  },
  {
    command: "mybotstyle",
    description: "Показать стиль личного чата с ботом",
  },
  {
    command: "resetbotstyle",
    description: "Сбросить стиль личного чата с ботом",
  },
  {
    command: "setautostyle",
    description: "Задать стиль автоответов",
  },
  {
    command: "myautostyle",
    description: "Показать стиль автоответов",
  },
  {
    command: "resetautostyle",
    description: "Сбросить стиль автоответов",
  },
  {
    command: "setgroupstyle",
    description: "Задать стиль группы по chat ID",
  },
  {
    command: "mygroupstyle",
    description: "Показать стиль группы по chat ID",
  },
  {
    command: "resetgroupstyle",
    description: "Сбросить стиль группы по chat ID",
  },
  {
    command: "chatid",
    description: "Показать ID текущего чата",
  },
  {
    command: "helpstyle",
    description: "Показать простую инструкцию по стилям",
  },
];
