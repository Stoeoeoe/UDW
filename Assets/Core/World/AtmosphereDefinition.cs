using System;
using Core.TimeAndWeather;
using UnityEngine;

namespace Core.World
{
    /// <summary>
    /// Reusable, moddable ambient atmosphere definition imported from <c>terrain/*.atmosphere.json</c>.
    /// Combines generic emitter layers (camera-wrapped motes, surface-anchored vents, orbiting creatures,
    /// drifting fog sheets, pulsing ground fissures, and optional mood tint/vignette overlay)
    /// with optional time/season/weather gates and read-only Lua condition expressions.
    /// </summary>
    public sealed class AtmosphereDefinition : ScriptableObject
    {
        public string displayName;
        public AtmosphereGate gate;
        public AtmosphereOverlay overlay;
        public AtmosphereMoteLayer[] motes = Array.Empty<AtmosphereMoteLayer>();
        public AtmosphereVentLayer[] vents = Array.Empty<AtmosphereVentLayer>();
        public AtmosphereOrbiterLayer[] orbiters = Array.Empty<AtmosphereOrbiterLayer>();
        public AtmosphereFogLayer[] fog = Array.Empty<AtmosphereFogLayer>();
        public AtmosphereFissureLayer[] fissures = Array.Empty<AtmosphereFissureLayer>();
    }

    [Serializable]
    public struct AtmosphereGate
    {
        /// <summary>Allowed bands ("day", "dusk", "night"); empty allows all hours.</summary>
        public string[] timeOfDay;
        /// <summary>Allowed seasons; empty allows all seasons.</summary>
        public Season[] seasons;
        /// <summary>Allowed weather IDs or labels (case-insensitive); empty allows all weather.</summary>
        public string[] weather;
        /// <summary>Optional read-only MoonSharp Lua condition evaluated on state transitions.</summary>
        public string condition;

        public bool MatchesTime(int hour)
        {
            if (timeOfDay == null || timeOfDay.Length == 0) return true;
            var band = hour >= 6 && hour < 17 ? "day" : hour >= 17 && hour < 20 ? "dusk" : "night";
            foreach (var allowed in timeOfDay)
                if (string.Equals(allowed, band, StringComparison.OrdinalIgnoreCase)) return true;
            return false;
        }

        public bool MatchesSeason(Season season)
        {
            if (seasons == null || seasons.Length == 0) return true;
            foreach (var allowed in seasons)
                if (allowed == season) return true;
            return false;
        }

        public bool MatchesWeather(WeatherData current)
        {
            if (weather == null || weather.Length == 0) return true;
            if (!current) return false;
            foreach (var allowed in weather)
            {
                if (string.Equals(allowed, current.Id, StringComparison.OrdinalIgnoreCase)
                    || string.Equals(allowed, current.label, StringComparison.OrdinalIgnoreCase))
                    return true;
            }
            return false;
        }
    }

    [Serializable]
    public struct AtmosphereMoteLayer
    {
        public Color color;
        [Range(0, 1)] public float alpha;
        [Min(0)] public int count;
        [Range(1, 2)] public int size;
        public Vector2 speed;
        public Vector2 driftY;
        public AtmosphereGate gate;
    }

    [Serializable]
    public struct AtmosphereVentLayer
    {
        public GroundMaterial[] materials;
        [Min(0)] public int maxCount;
        [Min(0)] public float spacing;
        public Color color;
        [Range(0, 1)] public float alpha;
        public Vector2 riseSpeed;
        public Vector2 driftX;
        public Vector2 lifetime;
        public Vector2 scale;
        [Min(1)] public int puffsPerVent;
        public AtmosphereGate gate;
    }

    [Serializable]
    public struct AtmosphereOrbiterLayer
    {
        public Color color;
        [Range(0, 1)] public float alpha;
        [Min(0)] public int count;
        public float heightOffset;
        public Vector2 radiusX;
        public Vector2 radiusY;
        public Vector2 angularSpeed;
        public Vector2 flapSpeed;
        public bool requiresSea;
        public AtmosphereGate gate;
    }

    [Serializable]
    public struct AtmosphereOverlay
    {
        public bool enabled;
        public Color tint;
        [Range(0, 1)] public float tintAlpha;
        public Color vignetteColor;
        [Range(0, 1)] public float vignetteAlpha;
        [Range(0, 1)] public float vignetteInner;
        [Range(0.1f, 1.5f)] public float vignetteOuter;
        [Range(0, 0.5f)] public float pulseStrength;
        [Min(0)] public float pulseSpeed;
        public Color ambientColor;
        [Range(0, 1)] public float ambientStrength;
        [Range(0, 3)] public float bloomIntensity;
        [Range(0, 2)] public float bloomThreshold;
        public AtmosphereGate gate;
    }

    [Serializable]
    public struct AtmosphereFogLayer
    {
        public Color color;
        [Range(0, 1)] public float alpha;
        [Min(0)] public int count;
        public float heightOffset;
        public Vector2 scale;
        public Vector2 speed;
        public Vector2 driftY;
        public AtmosphereGate gate;
    }

    [Serializable]
    public struct AtmosphereFissureLayer
    {
        public GroundMaterial[] materials;
        public bool preferCliffBase;
        [Min(0)] public int maxCount;
        [Min(0)] public float spacing;
        public Color color;
        public Color coreColor;
        [Range(0, 1)] public float alpha;
        public Vector2 pulseSpeed;
        public Vector2 scale;
        public Color lightColor;
        [Min(0)] public float lightRadius;
        [Min(0)] public float lightHeight;
        public AtmosphereGate gate;
    }
}
