import { mark } from './mascot.mjs';

const labels = {
  ask: ['Thinking', 'Berfikir'],
  plan: ['Planning', 'Merancang'],
  review: ['Reviewing code', 'Menyemak kod'],
  build: ['Preparing changes', 'Menyediakan perubahan'],
  mini: ['Mini Sub Buma', 'Mini Sub Buma'],
  search: ['Searching the web', 'Mencari di web'],
  mcp: ['Connecting to MCP', 'Menyambung ke MCP'],
  models: ['Loading models', 'Memuatkan model'],
  run: ['Running command', 'Menjalankan arahan'],
  deploy: ['Publishing', 'Menerbitkan'],
  check: ['Checking files', 'Menyemak fail'],
  export: ['Exporting project', 'Mengeksport projek'],
  studio: ['Opening Studio', 'Membuka Studio'],
  projects: ['Loading projects', 'Memuatkan projek'],
  templates: ['Loading templates', 'Memuatkan templat'],
  preview: ['Opening preview', 'Membuka pratonton'],
  undo: ['Restoring edit', 'Mengundur suntingan'],
  connections: ['Checking connections', 'Menyemak sambungan'],
  link: ['Connecting to Studio', 'Menyambung ke Studio'],
  sessions: ['Loading sessions', 'Memuatkan sesi'],
  new: ['Getting ready', 'Bersedia'],
  read_file: ['Reading files', 'Membaca fail'],
  search_files: ['Searching files', 'Mencari fail'],
  edit_file: ['Editing files', 'Menyunting fail'],
  start_server: ['Starting server', 'Memulakan pelayan'],
};
const alias = {
  web_search: 'search',
  mini_sub_buma: 'mini',
  mcp_call: 'mcp',
  mcp_list: 'mcp',
  run_command: 'run',
  list_files: 'read_file',
  write_file: 'edit_file',
  image: 'ask',
};

// There is only one terminal status line, including during parallel model calls.
// Never echo a prompt, command argument or file path into that line.
export function activity(output) {
  let frame = 0,
    timer,
    visible = false,
    paused = false,
    ui,
    label;
  function phase(name) {
    const key = Object.hasOwn(alias, name) ? alias[name] : name;
    label = Object.hasOwn(labels, key) ? ui.t(...labels[key]) : ui.t('Working', 'Sedang bekerja');
  }
  function hide() {
    if (visible) output.write('\r\x1b[2K');
    visible = false;
  }
  function tick() {
    if (paused) return;
    const width = output.columns || 80;
    if (width < 12) return hide();
    const dots = ui.ascii
      ? ['.  ', '.. ', '...', ' ..', '  .', '   ']
      : ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
    const icon = mark({ ...ui, blink: frame % 17 === 8 });
    const title = label.slice(0, Math.max(0, width - (ui.ascii ? 14 : 11)));
    output.write(
      '\r\x1b[2K' +
        icon +
        '  ' +
        ui.paint('38;2;247;184;62', dots[frame % dots.length]) +
        ' ' +
        title,
    );
    visible = true;
    frame++;
  }
  return {
    hide,
    pause() {
      paused = true;
      hide();
    },
    resume() {
      paused = false;
    },
    phase(name) {
      if (timer) phase(name);
    },
    async run(options, name, task) {
      if (!options.motion || timer) return task();
      ui = options;
      phase(name);
      timer = setInterval(tick, 105);
      timer.unref();
      try {
        tick();
        return await task();
      } finally {
        clearInterval(timer);
        timer = null;
        hide();
      }
    },
  };
}
export const motion = activity(process.stderr);
