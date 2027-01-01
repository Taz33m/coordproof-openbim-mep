import { range } from './performance.js';

// Area and quantity describe the source panel. When mapping to another
// wall it inherits this bridge density, irrespective of its gross area.
function equivalent({ inputs, solution }, area, quantity) {
  range(area, 0.1, 10000, 'Panel area (m²)');
  const point = solution.chi != null;
  range(quantity, 0, 1000000, point ? 'Point count' : 'Strip length');
  if (point && !Number.isInteger(quantity)) throw Error('Enter a whole number of points.');
  if (quantity && !inputs.bridgeMm) throw Error('Use zero bridges for a plain panel.');
  // Each bridge is evaluated with insulated edges one metre apart.
  if (quantity > area) throw Error('Allow at least 1 m² per point or metre of strip.');
  const u = solution.u + (quantity * (point ? solution.chi : solution.psi)) / area;
  const resistance = 1 / u - inputs.rsi - inputs.rse;
  range(resistance, 0.001, 1000, 'Equivalent material resistance');
  return { area, quantity, point, u, resistance };
}

export function wallNames(model) {
  const versions = Object.values(model?.Version ?? {});
  if (versions.length !== 1 || versions[0]?.version_identifier !== '26.2')
    throw Error('Select an EnergyPlus 26.2 epJSON model.');
  const names = Object.entries(model['BuildingSurface:Detailed'] ?? {})
    .filter(
      ([, surface]) =>
        surface?.outside_boundary_condition === 'Outdoors' &&
        surface.surface_type === 'Wall' &&
        surface.construction_name,
    )
    .map(([name]) => name);
  if (!names.length) throw Error('No outdoor detailed walls in this model.');
  return names;
}

export function wallVariant(model, wall, thermal, area, quantity) {
  if (!wall || !wallNames(model).includes(wall)) throw Error('Choose an outdoor wall.');
  const { resistance } = equivalent(thermal, area, quantity);
  const copy = structuredClone(model);
  const name = 'CoordProof ' + crypto.getRandomValues(new Uint32Array(2)).join('-');
  copy['Material:NoMass'] ??= {};
  copy.Construction ??= {};
  copy['Material:NoMass'][name] = { roughness: 'MediumRough', thermal_resistance: resistance };
  copy.Construction[name] = { outside_layer: name };
  copy['BuildingSurface:Detailed'][wall].construction_name = name;
  return copy;
}

// Transmit only resistance and generic geometry. No project names, IDs,
// filenames or other strings from the model go into the executable input.
export function testCell(thermal, area, quantity, annual) {
  const { inputs } = thermal;
  const panel = equivalent(thermal, area, quantity);
  range(inputs.inside, 10, 35, 'Cell setpoint (°C)');
  if (!annual) range(inputs.outside, -60, 60, 'Design temperature (°C)');
  const film = 1 / inputs.rsi;
  range(film, 0.1, 1000, 'Inside film coefficient');
  const id =
    'CP' +
    Array.from(crypto.getRandomValues(new Uint8Array(10)), (v) => v.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase();
  const s = Math.sqrt(area);
  const vertices = [
    [0, 0, 0],
    [s, 0, 0],
    [s, s, 0],
    [0, s, 0],
    [0, 0, s],
    [s, 0, s],
    [s, s, s],
    [0, s, s],
  ];
  const surfaces = {};
  function face(name, type, corners) {
    surfaces[name] = {
      surface_type: type,
      zone_name: 'Cell',
      construction_name: type === 'Floor' ? 'Slab' : 'Panel',
      outside_boundary_condition: name === id ? 'OtherSideCoefficients' : 'Adiabatic',
      ...(name === id ? { outside_boundary_condition_object: 'Boundary' } : {}),
      sun_exposure: 'NoSun',
      wind_exposure: 'NoWind',
      vertices: corners.map((i) => {
        const [x, y, z] = vertices[i];
        return { vertex_x_coordinate: x, vertex_y_coordinate: y, vertex_z_coordinate: z };
      }),
    };
  }
  face(id, 'Wall', [4, 0, 1, 5]);
  face('East', 'Wall', [5, 1, 2, 6]);
  face('North', 'Wall', [6, 2, 3, 7]);
  face('West', 'Wall', [7, 3, 0, 4]);
  face('Floor', 'Floor', [0, 3, 2, 1]);
  face('Roof', 'Roof', [7, 4, 5, 6]);
  const period = annual
    ? {
        RunPeriod: { Year: { begin_month: 1, begin_day_of_month: 1, end_month: 12, end_day_of_month: 31 } },
      }
    : {
        'Site:Location': { Chicago: { latitude: 41.98, longitude: -87.92, time_zone: -6, elevation: 201 } },
        'SizingPeriod:DesignDay': {
          Constant: {
            sky_clearness: 0,
            month: 1,
            day_of_month: 21,
            day_type: 'WinterDesignDay',
            maximum_dry_bulb_temperature: inputs.outside,
            daily_dry_bulb_temperature_range: 0,
            humidity_condition_type: 'WetBulb',
            wetbulb_or_dewpoint_at_maximum_dry_bulb: inputs.outside,
            wind_speed: 0,
            wind_direction: 0,
          },
        },
      };
  const epJSON = {
    Version: { Version: { version_identifier: '26.2' } },
    Building: { CoordProof: {} },
    Timestep: { Step: { number_of_timesteps_per_hour: 6 } },
    SimulationControl: {
      Run: {
        run_simulation_for_sizing_periods: annual ? 'No' : 'Yes',
        run_simulation_for_weather_file_run_periods: annual ? 'Yes' : 'No',
      },
    },
    ...period,
    GlobalGeometryRules: {
      Rules: {
        starting_vertex_position: 'UpperLeftCorner',
        vertex_entry_direction: 'Counterclockwise',
        coordinate_system: 'World',
      },
    },
    Zone: { Cell: {} },
    // Rsi already combines convection and radiation. Minimize additional
    // longwave exchange in the test cell only. EnergyPlus requires > 0.
    'Material:NoMass': {
      Equivalent: {
        roughness: 'MediumRough',
        thermal_absorptance: 0.00001,
        thermal_resistance: panel.resistance,
      },
    },
    Material: {
      Concrete: {
        roughness: 'MediumRough',
        thickness: 0.1,
        conductivity: 1.4,
        density: 2200,
        specific_heat: 880,
      },
    },
    Construction: { Panel: { outside_layer: 'Equivalent' }, Slab: { outside_layer: 'Concrete' } },
    'BuildingSurface:Detailed': surfaces,
    'SurfaceProperty:OtherSideCoefficients': {
      Boundary: {
        combined_convective_radiative_film_coefficient: 1 / inputs.rse,
        constant_temperature: annual ? 0 : inputs.outside,
        constant_temperature_coefficient: annual ? 0 : 1,
        external_dry_bulb_temperature_coefficient: annual ? 1 : 0,
      },
    },
    'SurfaceProperty:ConvectionCoefficients': {
      Inside: {
        surface_name: id,
        convection_coefficient_1_location: 'Inside',
        convection_coefficient_1_type: 'Value',
        convection_coefficient_1: film,
      },
    },
    ScheduleTypeLimits: { Number: {} },
    'Schedule:Constant': {
      Mode: { schedule_type_limits_name: 'Number', hourly_value: 3 },
      Setpoint: { schedule_type_limits_name: 'Number', hourly_value: inputs.inside },
    },
    'ZoneControl:Thermostat': {
      Control: {
        zone_or_zonelist_name: 'Cell',
        control_type_schedule_name: 'Mode',
        control_1_object_type: 'ThermostatSetpoint:SingleHeatingOrCooling',
        control_1_name: 'Target',
      },
    },
    'ThermostatSetpoint:SingleHeatingOrCooling': {
      Target: { setpoint_temperature_schedule_name: 'Setpoint' },
    },
    'ZoneHVAC:IdealLoadsAirSystem': {
      Ideal: {
        zone_supply_air_node_name: 'Supply',
        dehumidification_control_type: 'None',
        humidification_control_type: 'None',
      },
    },
    'ZoneHVAC:EquipmentList': {
      Equipment: {
        equipment: [
          {
            zone_equipment_object_type: 'ZoneHVAC:IdealLoadsAirSystem',
            zone_equipment_name: 'Ideal',
            zone_equipment_cooling_sequence: 1,
            zone_equipment_heating_or_no_load_sequence: 1,
          },
        ],
      },
    },
    'ZoneHVAC:EquipmentConnections': {
      Connections: {
        zone_name: 'Cell',
        zone_conditioning_equipment_list_name: 'Equipment',
        zone_air_inlet_node_or_nodelist_name: 'Supply',
        zone_air_node_name: 'Air',
        zone_return_air_node_or_nodelist_name: 'Return',
      },
    },
    'OutputControl:Files': { Files: { output_csv: 'Yes' } },
    'Output:Variable': Object.fromEntries(
      variables.map(([key, variable_name]) => [
        variable_name,
        { variable_name, key_value: key || id, reporting_frequency: 'Hourly' },
      ]),
    ),
  };
  return { epJSON, run: { id, annual, ...panel } };
}

const variables = [
  ['', 'Surface Inside Face Conduction Heat Transfer Rate', 'W'],
  ['', 'Surface Inside Face Temperature', 'C'],
  ['', 'Surface Outside Face Temperature', 'C'],
  ['Cell', 'Zone Mean Air Temperature', 'C'],
  ['Ideal', 'Zone Ideal Loads Zone Sensible Heating Energy', 'J'],
  ['Ideal', 'Zone Ideal Loads Zone Sensible Cooling Energy', 'J'],
];

// Native EnergyPlus CSV for the exported test cell. Match the unique wall,
// units and frequency, even if the engine returns columns in another order.
export function importEnergy(text, run) {
  const lines = text.trim().split(/\r?\n/);
  const headers = lines
    .shift()
    .split(',')
    .map((v) => v.trim().toUpperCase());
  const hours = lines.length;
  if (headers[0] !== 'DATE/TIME' || !(run.annual ? [8760, 8784].includes(hours) : hours === 24))
    throw Error('Select a complete hourly eplusout.csv from this run.');
  const indices = variables.map(([key, name, unit]) => {
    const label = ((key || run.id) + ':' + name + ' [' + unit + '](Hourly)').toUpperCase();
    const i = headers.indexOf(label);
    if (i === -1 || headers.lastIndexOf(label) !== i)
      throw Error('Missing or duplicate output. Check the exported case and hourly variables.');
    return i;
  });
  let heating = 0,
    cooling = 0,
    net = 0,
    peak = 0,
    min = Infinity,
    max = -Infinity,
    meanAir = 0;
  const start = Date.UTC(hours === 8784 ? 2024 : 2025, 0, run.annual ? 1 : 21);
  for (const [j, line] of lines.entries()) {
    const row = line.split(',').map((v) => v.trim());
    const date = new Date(start + j * 3600000);
    const expected =
      date.toISOString().slice(5, 10).replace('-', '/') +
      ' ' +
      String((j % 24) + 1).padStart(2, '0') +
      ':00:00';
    if (row.length !== headers.length || row[0].replace(/ +/g, ' ') !== expected)
      throw Error('Missing or out-of-order EnergyPlus hour at row ' + (j + 2) + '.');
    const [q, ti, to, air, heat, cool] = indices.map((i) => {
      if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(row[i]) || !(Math.abs(+row[i]) <= 1e18))
        throw Error('Invalid EnergyPlus value at row ' + (j + 2) + '.');
      return +row[i];
    });
    if (
      heat < 0 ||
      cool < 0 ||
      Math.abs(air) > 100 ||
      Math.abs(ti) > 150 ||
      Math.abs(to) > 150 ||
      Math.abs(q - ((to - ti) * run.area) / run.resistance) > Math.max(0.05, 0.001 * Math.abs(q))
    )
      throw Error('EnergyPlus output does not match the equivalent panel at row ' + (j + 2) + '.');
    heating += heat;
    cooling += cool;
    net += q;
    peak = Math.max(peak, Math.abs(q));
    min = Math.min(min, ti);
    max = Math.max(max, ti);
    meanAir += air;
  }
  return {
    hours,
    heatingKWh: heating / 3.6e6,
    coolingKWh: cooling / 3.6e6,
    netIntoCellKWh: net / 1000,
    peakAbsW: peak,
    minInsideC: min,
    maxInsideC: max,
    meanAirC: meanAir / hours,
  };
}
