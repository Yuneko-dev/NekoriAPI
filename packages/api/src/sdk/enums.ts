export enum PluginLanguage {
  Arabic = '\u200eالعربية',
  Chinese = '中文, 汉语, 漢語',
  English = 'English',
  French = 'Français',
  Indonesian = 'Bahasa Indonesia',
  Japanese = '日本語',
  Korean = '조선말, 한국어',
  Polish = 'Polski',
  Portuguese = 'Português',
  Russian = 'Русский',
  Spanish = 'Español',
  Thai = 'ไทย',
  Turkish = 'Türkçe',
  Ukrainian = 'Українська',
  Vietnamese = 'Tiếng Việt',
  Multi = 'Multi',
}
export enum ContentType {
  Novel = 'novel',
  Image = 'image',
  Video = 'video',
  Mixed = 'mixed',
}
export enum ContentWarning {
  Unspecified = 0,
  Safe = 1,
  Mixed = 2,
  Nsfw = 3,
}
export enum WorkStatus {
  Unknown = 'Unknown',
  Ongoing = 'Ongoing',
  Completed = 'Completed',
  Licensed = 'Licensed',
  PublishingFinished = 'Publishing Finished',
  Cancelled = 'Cancelled',
  OnHiatus = 'On Hiatus',
  Stub = 'STUB',
  Inactive = 'Inactive',
}
export enum ChapterLayout {
  Flat = 'flat',
  Volume = 'volume',
  Paged = 'paged',
}
export enum ChapterState {
  Ready = 'ready',
  Checkpoint = 'checkpoint',
}
export enum OutputTarget {
  JavaScript = 'js',
  Hermes = 'hermes',
  All = 'all',
}
export enum SettingPersistence {
  Persistent = 'persistent',
  Session = 'session',
  UntilUpdate = 'until-update',
}
export enum HomepageType {
  Popular = 'popular',
  Latest = 'latest',
  Custom = 'custom',
}
export enum InputType {
  Text = 'text',
  Password = 'password',
  MultiText = 'multitext',
  Number = 'number',
  Range = 'range',
  DateTime = 'datetime',
  Checkbox = 'checkbox',
  XCheckbox = 'xcheckbox',
  Switch = 'switch',
  Picker = 'picker',
  Radio = 'radio',
  Color = 'color',
  Group = 'group',
  Separator = 'separator',
}
export enum NekoriEvents {
  Ready = 'ready',
  HomepageAction = 'homepage.action',
  InputAutocomplete = 'input.autocomplete',
  SettingChange = 'setting.change',
  StorageChange = 'storage.change',
}
export enum ChangeCause {
  User = 'user',
  Plugin = 'plugin',
  Host = 'host',
  Expired = 'expired',
  SessionEnd = 'session-end',
  PluginUpdate = 'plugin-update',
}
export enum CancelReason {
  Cancelled = 'cancelled',
  Timeout = 'timeout',
  ScopeClosed = 'scope-closed',
}
