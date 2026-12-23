using System;
using Core.World;
using UnityEngine.Scripting;

namespace Core.Scripting
{
    /// <summary>Scene-bound Lua API for runtime atmosphere overrides and wind control in cutscenes and scripts.</summary>
    [LuaModule("Atmosphere")]
    public sealed class AtmosphereLuaApi
    {
        private static IslandAtmosphere RequireAtmosphere() =>
            IslandAtmosphere.Current
                ? IslandAtmosphere.Current
                : throw new InvalidOperationException("Atmosphere actions require an outdoor TerrainMap with IslandAtmosphere.");

        [Preserve]
        public static void ValidatePreset(string atmosphereId, double intensity)
        {
            if (string.IsNullOrWhiteSpace(atmosphereId))
                throw new ArgumentException("Atmosphere ID is required.", nameof(atmosphereId));
            if (!double.IsFinite(intensity) || intensity < 0 || intensity > 3)
                throw new ArgumentOutOfRangeException(nameof(intensity), "Atmosphere intensity must be between 0 and 3.");
            RequireAtmosphere().ValidateAtmosphereId(atmosphereId);
        }

        [Preserve]
        public static void ValidateWind(double vx, double vy)
        {
            if (!double.IsFinite(vx) || !double.IsFinite(vy) || Math.Abs(vx) > 5 || Math.Abs(vy) > 5)
                throw new ArgumentOutOfRangeException(nameof(vx), "Wind components must be finite values within [-5, 5].");
        }

        [LuaCall(writesState: true), Preserve]
        [LuaAction("atmosphere.setPreset", "Set atmosphere preset", "Atmosphere",
            "Override the active outdoor atmosphere with a preset from the terrain palette and an intensity multiplier (0–3).",
            "cutscene", Validator = nameof(ValidatePreset), Phases = new[] { "setup", "sequence", "completion" })]
        [LuaPreview(LuaPreviewSpatialState.Described)]
        public void SetPreset(string atmosphereId, double intensity = 1.0)
        {
            ValidatePreset(atmosphereId, intensity);
            RequireAtmosphere().SetOverride(atmosphereId, (float)intensity);
        }

        [LuaCall(writesState: true), Preserve]
        [LuaAction("atmosphere.clearOverride", "Clear atmosphere override", "Atmosphere",
            "Restore the map's authored atmosphere presets and default wind.",
            "cutscene", Phases = new[] { "setup", "sequence", "completion" })]
        [LuaPreview(LuaPreviewSpatialState.Described)]
        public void ClearOverride() => RequireAtmosphere().ClearOverride();

        [LuaCall(writesState: true), Preserve]
        [LuaAction("atmosphere.setWind", "Set atmosphere wind", "Atmosphere",
            "Override ambient mote and vent drift velocity in tiles per second (each axis in [-5, 5]).",
            "cutscene", Validator = nameof(ValidateWind), Phases = new[] { "setup", "sequence", "completion" })]
        [LuaPreview(LuaPreviewSpatialState.Described)]
        public void SetWind(double vx, double vy)
        {
            ValidateWind(vx, vy);
            RequireAtmosphere().SetWind((float)vx, (float)vy);
        }
    }
}
