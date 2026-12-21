// Synthetic data only. A fixed seed keeps each cell identical across plots and reloads.
const exampleCells = Array.from({length: 18}, (_, index) => {
    const group = Math.floor(index / 6);
    const project = 'DEM00' + (group + 1);
    const batch = Math.floor(index / 3);
    const experiment = project + (batch % 2 ? 'AB' : 'AA');
    return {
        id: index + 1,
        barcode: 'DEMO-' + 'ABC'[group] + String(index % 6 + 1).padStart(3, '0'),
        order: 'TEST-0' + (batch + 1), project,
        project_id: group + 1, experiment, experiment_id: batch + 1,
        project_description: ['常温循环寿命', '高温稳定性', '倍率性能'][group],
        experiment_description: ['常温首批验证', '常温复测', '高温首批验证', '高温复测', '倍率首批验证', '倍率复测'][batch],
        step: experiment + '-AS00', step_id: batch + 1,
        description: ['基准配方', '高载量组', '电解液对照组'][group],
        item: ['常温循环', '高温循环', '倍率测试'][group],
        mass: (0.011 + index % 4 * 0.00015).toFixed(5),
    };
});

// A separate project exercises bulk selection without changing the original demo barcodes.
for (let i = 0; i < 120; i++) {
    const cohort = Math.floor(i / 30);
    const step = Math.floor(i / 15);
    const experiment = 'DEM004A' + 'ABCD'[cohort];
    const description = ['基准组', '方案 B', '方案 C', '方案 D'][cohort];
    exampleCells.push({
        id: 19 + i, barcode: 'DEMO-D' + String(i + 1).padStart(3, '0'),
        project: 'DEM004', project_id: 4, project_description: '循环寿命对照',
        experiment, experiment_id: 7 + cohort, experiment_description: description,
        step: experiment + '-AS0' + step % 2, step_id: 7 + step,
        description: description + ' · 第 ' + (step % 2 + 1) + ' 批',
        item: '常温循环', order: 'TEST-D' + (step + 1), cohort,
        mass: (0.011 + (i % 7) * 0.00003).toFixed(5),
    });
}

export function largeExampleBoard(limit = 100) {
    const cycle = {mode: 'cycles', x: 'cycle'};
    const pulse = {mode: 'dcir', x: 'cycle', filter: 'soc', soc: 50};
    const cap = {mode: 'cap', x: 'stage', filter: 'all'};
    const raw = {mode: 'points', x: 'time', start: 1, end: 1};
    const charts = [
        [cycle, 'retention', '容量保持率'],
        [pulse, 'resistance', '内阻 · 50% SOC'],
        [cycle, 'discharge', '放电容量'],
        [cycle, 'specific', '放电克容量'],
        [cycle, 'efficiency', '库仑效率'],
        [cycle, 'temperature', '循环温度'],
        [cap, 'discharge', '活化与放电容量'],
        [cap, 'efficiency', '活化与库仑效率'],
        [raw, 'voltage', '首圈电压'],
        [raw, 'current', '首圈电流'],
        [{...pulse, soc: 20}, 'drop', '压降 · 20% SOC'],
        [{mode: 'dcir', x: 'soc', filter: 'latest'}, 'resistance', '末圈内阻与 SOC'],
    ].map(([cfg, y, title]) => ({...cfg, y, title, right: '', legend: 'experiment', kind: 'line', wide: false}));
    // Keep all four experiments represented without changing the original project or barcodes.
    const ids = exampleCells.filter(c => c.project_id === 4 && (c.id - 19) % 30 < Math.floor(limit / 4))
        .map(c => c.id);
    return {name: '多实验循环监控 · DEM004', ids, charts};
}

// These are preview schemas, not names of production database tables.
// Each field key maps to a column in the records returned by its own reader.
const metrics = {
    cycle: '圈次', discharge: '放电容量 (mAh)', charge: '充电容量 (mAh)',
    retention: '容量保持率 (%)', efficiency: '库仑效率 (%)',
    specific: '放电克容量 (mAh/g)', resistance: '直流内阻 (mΩ)', temperature: '温度 (°C)',
    time: '累计时间 (s)', voltage: '电压 (V)', current: '电流 (mA)', capacity: '放电容量 (mAh)',
    step: '工步号', stepTime: '工步时间 (s)', power: '功率 (mW)',
    stage: '测试阶段', sequence: '测试序号', rate: '倍率 (C)',
    soc: 'SOC (%)', pulse: '脉冲电流 (mA)', before: '脉冲前电压 (V)', after: '脉冲后电压 (V)',
    drop: '压降 (mV)', duration: '脉冲时长 (s)',
};

const tables = {
    points: {
        name: 'Raw Data', hint: '每行一个采样点，按累计时间排序，每 60 秒采样一次。',
        fields: ['time', 'cycle', 'step', 'stepTime', 'voltage', 'current', 'power', 'capacity', 'charge', 'temperature'],
        x: 'time', y: 'voltage', right: 'current', start: 1, end: 1, read: rawSamples,
    },
    cycles: {
        name: 'Cycle', hint: '每行一圈，容量保持率以第 1 圈放电容量为基准。',
        fields: ['cycle', 'discharge', 'charge', 'retention', 'efficiency', 'specific', 'temperature', 'resistance'],
        x: 'cycle', y: 'discharge', read: cycleRows,
    },
    cap: {
        name: 'CAP', hint: '每行一次测试，活化预处理与容量测试按先后顺序显示。',
        fields: ['stage', 'sequence', 'rate', 'charge', 'discharge', 'specific', 'efficiency', 'temperature'],
        x: 'stage', y: 'discharge', filter: 'all', read: capacityRows,
    },
    dcir: {
        name: 'DCIR', hint: '每行一次放电脉冲，可固定圈次比较 SOC，或固定 SOC 追踪内阻。',
        fields: ['soc', 'cycle', 'resistance', 'before', 'after', 'drop', 'pulse', 'duration', 'temperature'],
        x: 'soc', y: 'resistance', filter: 'latest', read: pulseRows,
    },
};

// Shared synthetic cell properties. Sample points are generated on their own time
// grid, never interpolated from a table of per-cycle summaries.
function cellState(cell, cycle) {
    const seed = cell.id % 101;
    const mass = Number(cell.mass);
    const initial = (mass || 0.011) * (183 - seed % 5 * 1.3);
    const age = (cycle - 1) / 299;
    const noise = Math.sin(seed * 14.21 + cycle * 2.35) * Math.cos(cycle * 7.3);
    const fade = cell.cohort == null ? 8 + seed % 6 * 2 : 7 + cell.cohort * 4 + (seed % 11) * .21;
    const retention = 100 - fade * age - 6 * age ** 4
        + (cycle === 1 ? 0 : 0.18 * noise + 0.22 * Math.sin(age * 19 + seed));
    const discharge = initial * retention / 100;
    const efficiency = 99.86 - 8 * Math.exp(-(cycle - 1) / 1.5) + noise * 0.08 - 0.08 * age;
    return {
        cycle, discharge, retention, efficiency, charge: discharge * 100 / efficiency,
        specific: mass ? discharge / mass : null,
        resistance: 36 + (cell.cohort == null ? seed % 7 * 2 : cell.cohort * 4 + seed % 9 * .35) + age * (16 + (cell.cohort == null ? seed % 9 : fade * .7)) + 12 * age ** 4 + noise * 0.55,
        temperature: (cell.item === '高温循环' ? 45 : 25) + age + noise * 0.6,
    };
}

function cycleRows(cell, config) {
    const rows = [];
    const last = Math.min(config.end || 300, 300);
    for (let cycle = config.start || 1; cycle <= last; cycle++) rows.push(cellState(cell, cycle));
    return rows;
}

function rawSamples(cell, config) {
    const rows = [];
    const last = Math.min(config.end || 300, 300);
    for (let cycle = config.start || 1; cycle <= last; cycle++) {
        const state = cellState(cell, cycle);
        for (let i = 0; i < 120; i++) {
            const charging = i >= 60;
            const t = (i % 60) / 59;
            const soc = charging ? t : 1 - t;
            const current = charging ? state.charge : -state.discharge;
            const voltage = 3.44 + 0.52 * soc + 0.23 * soc ** 8 - 0.48 * (1 - soc) ** 12
                + current * state.resistance / 1000 + 0.002 * Math.sin(i * 3.7 + cell.id);
            rows.push({
                cycle, time: (cycle - 1) * 7200 + i * 60, step: charging ? 2 : 1, stepTime: (i % 60) * 60,
                current, voltage, power: current * voltage,
                capacity: charging ? null : state.discharge * t, charge: charging ? state.charge * t : null,
                temperature: state.temperature + 1.5 * Math.sin(Math.PI * t),
            });
        }
    }
    return rows;
}

function capacityRows(cell, config) {
    const mass = Number(cell.mass);
    const initial = cellState(cell, 1);
    const stages = [
        ['活化 1', 0.1, 0.89, 89], ['活化 2', 0.2, 0.96, 96.2], ['活化 3', 0.2, 0.99, 98.1],
        ['容量 1', 0.2, 1, 99.1], ['容量 2', 0.5, 0.97, 99.4], ['容量 3', 1, 0.93, 99.5],
    ];
    const rows = [];
    stages.forEach(([stage, rate, factor, efficiency], i) => {
        if (config.filter === 'activation' && i >= 3 || config.filter === 'capacity' && i < 3) return;
        const discharge = initial.discharge * factor;
        rows.push({
            stage, sequence: i + 1, rate, discharge, charge: discharge * 100 / efficiency,
            specific: mass ? discharge / mass : null, efficiency, temperature: initial.temperature + rate,
        });
    });
    return rows;
}

const socLevels = [10, 20, 30, 40, 50, 60, 70, 80, 90];

function pulseRows(cell, config) {
    const fixedSoc = config.filter === 'soc';
    const levels = fixedSoc ? [config.soc ?? 50] : socLevels;
    const first = fixedSoc ? 1 : config.testCycle ?? 300;
    const last = fixedSoc ? 300 : Math.min(first, 300);
    const rows = [];
    for (let cycle = first; cycle <= last; cycle++) {
        const state = cellState(cell, cycle);
        for (const soc of levels) {
            const pulse = -2 * state.discharge;
            const before = 3.25 + 0.009 * soc;
            const resistance = state.resistance * (1 + 0.0002 * (soc - 50) ** 2);
            const drop = Math.abs(pulse) * resistance / 1000;
            rows.push({cycle, soc, resistance, pulse, duration: 10, before,
                after: before - drop / 1000, drop, temperature: state.temperature});
        }
    }
    return rows;
}

function simulatedRows(cell, config) {
    return tables[config.mode].read(cell, config);
}

export {exampleCells, metrics, tables, socLevels, simulatedRows};
