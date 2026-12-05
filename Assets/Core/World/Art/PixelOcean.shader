// The sea of a world: a flat surface drawn over the seabed, on the logical pixel grid, in a Mediterranean look.
// - Colour by depth: seven palette stops from clear turquoise over the sand to sapphire open sea, read from the
//   distance to land (_ShoreDistances, one value per world texel in pixels) bent by noise into sandbanks, hollows and
//   broad patches far out, with ragged edges. The shallowest steps are see-through, so the sand shelf under them shows,
//   with a caustic net of sunlight on it.
// - Travelling swells and shorter oblique ripples shade the surface according to its tilt.
// - The shore: each wave forms out in the shallows, breaks into foam, runs up to the land and draws back over wet
//   sand, leaving lacy foam that thins out before the next one. Stretches of coast take their waves at different times.
// The look is set on the material. The water profile (WaterProfile.Apply) gives the pixel size, animation rate, swell
// direction and which interactions show; WaterInteraction's globals give the sea state, rain, ripples and contact
// foam. Texels inside a cast shadow take the shadow tint. Ground the surface lies below hides it through the depth test.
Shader "World/Ocean"
{
    Properties
    {
        [HideInInspector] _ShoreDistances ("Shore distances", 2D) = "white" {}

        [Header(Water by depth)]
        _Water0 ("Clear shallows (alpha: how much it covers the sand)", Color) = (0.42, 0.93, 0.87, 0.18)
        _Water1 ("Turquoise", Color) = (0.2, 0.84, 0.84, 0.23)
        _Water2 ("Aqua", Color) = (0.08, 0.7, 0.8, 0.32)
        _Water3 ("Teal blue", Color) = (0.04, 0.55, 0.75, 0.46)
        _Water4 ("Aegean blue", Color) = (0.04, 0.41, 0.68, 0.67)
        _Water5 ("Deep blue", Color) = (0.04, 0.3, 0.59, 0.88)
        _Water6 ("Open sea", Color) = (0.04, 0.22, 0.5, 1)
        _DepthBands ("Pixels from land where turquoise, aqua, teal and Aegean blue begin", Vector) = (6, 16, 32, 54)
        _DeepBands ("Where deep blue (x) and open sea (y) begin; pixels the bands wander near the coast (z) and far out (w)", Vector) = (67, 95, 8, 22)

        [Header(Shallows)]
        _CausticColor ("Sunlight on the sand (alpha: strength)", Color) = (0.86, 1, 0.95, 0.7)
        _Caustics ("Caustics: start depth, end depth, cell size, speed", Vector) = (1.5, 68, 13, 0.68)

        [Header(Surface)]
        _GlintColor ("Sun glints on the brightest crests", Color) = (1, 1, 0.92, 1)

        [Header(Shore)]
        _FoamColor ("Foam", Color) = (0.96, 1, 0.98, 1)
        _WetSandColor ("Wet sand (alpha: how much it darkens the sand)", Color) = (0.55, 0.45, 0.32, 0.3)
        _ShoreWash ("Pixels the run-up reaches, seconds per wave, pixels out where waves form, how long foam lingers", Vector) = (5, 6.5, 22, 0.6)
        _TideOffset ("Shoreline shift in pixels (positive moves inland)", Range(-8, 3)) = 0
    }

    SubShader
    {
        Tags { "RenderType" = "Transparent" "RenderPipeline" = "UniversalPipeline" "Queue" = "Transparent" }
        Blend SrcAlpha OneMinusSrcAlpha
        ZWrite Off
        Cull Off

        Pass
        {
            Name "PixelOcean"
            Tags { "LightMode" = "UniversalForward" }

            HLSLPROGRAM
            #pragma vertex Vertex
            #pragma fragment Fragment
            #pragma target 3.5
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            #include "World.hlsl"

            TEXTURE2D(_ShoreDistances);
            half4 _Water0, _Water1, _Water2, _Water3, _Water4, _Water5, _Water6;
            float4 _DepthBands, _DeepBands, _Caustics, _ShoreWash;
            float _TideOffset;
            half4 _CausticColor, _GlintColor, _FoamColor, _WetSandColor;
            float _ShoreRange;    // Distances are capped at this many pixels: open water.
            // From the water profile.
            float _PixelsPerUnit, _AnimationFps;
            float4 _SwellShape;   // xy: the swell's travel direction.
            float4 _Interaction;  // Ripples, rain splashes, contact foam enabled.
            // Set by WaterInteraction for every camera; the arrays match its MaxRipples and MaxContacts.
            float _WaterSeaState, _WaterRain, _WaterContactCount, _WaterInteractionClock;
            float4 _WaterRipples[16], _WaterContacts[32];

            struct Attributes { float4 positionOS : POSITION; };
            struct Varyings
            {
                float4 positionCS : SV_POSITION;
                float3 positionWS : TEXCOORD0;
            };

            Varyings Vertex(Attributes input)
            {
                Varyings output;
                output.positionWS = TransformObjectToWorld(input.positionOS.xyz);
                output.positionCS = TransformWorldToHClip(output.positionWS);
                return output;
            }

            float Hash(float2 p)
            {
                uint2 cell = asuint(int2(p));
                uint h = cell.x * 1597334677u ^ cell.y * 3812015801u;
                h = (h ^ (h >> 16)) * 2246822519u;
                return float(h ^ (h >> 13)) * (1.0 / 4294967296.0);
            }

            float Noise(float2 p)
            {
                float2 cell = floor(p), f = frac(p);
                f = f * f * (3 - 2 * f);
                return lerp(lerp(Hash(cell), Hash(cell + float2(1,0)), f.x),
                    lerp(Hash(cell + float2(0,1)), Hash(cell + 1), f.x), f.y);
            }

            float Fbm(float2 p)
            {
                return Noise(p) * 0.57 + Noise(p * 2.03 + 17.1) * 0.29 + Noise(p * 4.11 + 31.7) * 0.14;
            }

            float ShoreDistance(int2 texel)
            {
                uint width, height;
                _ShoreDistances.GetDimensions(width, height);
                if (texel.x < 0 || texel.y < 0 || texel.x >= (int)width || texel.y >= (int)height) return _ShoreRange;
                return LOAD_TEXTURE2D(_ShoreDistances, texel).r;
            }

            half4 Water(int index)
            {
                return index <= 0 ? _Water0 : index == 1 ? _Water1 : index == 2 ? _Water2 : index == 3 ? _Water3
                    : index == 4 ? _Water4 : index == 5 ? _Water5 : _Water6;
            }

            // How deep the water looks, in pixels: the distance to land, bent into sandbanks and hollows near the coast
            // and into broad lighter and darker patches far out, with a little fine noise so band edges are ragged.
            float SeaDepth(float2 p, float distance)
            {
                float coast = (Fbm(p / 34) - 0.5) * 2 * _DeepBands.z * saturate(distance / 8);
                float patches = clamp((Fbm(p / 150 + 41.3) - 0.5) * 5, -1, 1);
                float ragged = (Noise(p / 3 + 71.3) - 0.5) * 2 * saturate(distance / 4);
                return distance + coast + ragged + patches * _DeepBands.w * saturate((distance - _DepthBands.w) / 30);
            }

            half4 WaterAtDepth(float depth)
            {
                float bands[6] = { _DepthBands.x, _DepthBands.y, _DepthBands.z, _DepthBands.w, _DeepBands.x, _DeepBands.y };
                float previous = 0;
                [unroll] for (int i = 0; i < 6; i++)
                {
                    if (depth < bands[i]) return lerp(Water(i), Water(i + 1), smoothstep(previous, bands[i], depth));
                    previous = bands[i];
                }
                return _Water6;
            }

            // Directional slopes of a long swell and two shorter cross-ripples. Their interference
            // changes the shape and length of the lit face as it travels across the water.
            void Surface(float2 p, float seconds, float depth, inout half3 color)
            {
                float2 travel = _SwellShape.xy;
                float2 uv = float2(dot(p, float2(travel.y, -travel.x)), dot(p, travel));
                float bend = Noise(uv / 31 + float2(0, -seconds * 0.035)) * 6;
                float swell = sin(uv.y * 0.22 + bend - seconds * 0.82);
                float chop = sin(dot(uv, float2(0.16, 0.41)) - seconds * 1.26 + bend * 0.7);
                float ripple = sin(dot(uv, float2(-0.23, 0.65)) - seconds * 1.48 + chop * 0.75);
                float slope = 0.49 * swell + 0.32 * chop + 0.19 * ripple;
                float strength = smoothstep(3, 29, depth) * (0.75 + _WaterSeaState * 0.45);
                // Soft dark troughs, colored sky on the lit faces and small glints at steep intersections.
                color *= 1 - strength * 0.30 * smoothstep(0.08, 0.78, -slope);
                color = lerp(color, _Water2.rgb, strength * 0.22 * smoothstep(0.12, 0.76, slope));
                color = lerp(color, _GlintColor.rgb, strength * 0.42 * smoothstep(0.86, 1, slope));
            }

            // Pixels between the nearest and second-nearest of a field of wandering points: small along the borders of
            // their cells, which make a net.
            float NetGap(float2 p, float seconds, float size, float salt)
            {
                float2 q = p / size;
                float2 cell = floor(q), local = frac(q);
                float nearest = 10, second = 10;
                [unroll] for (int y = -1; y <= 1; y++)
                    [unroll] for (int x = -1; x <= 1; x++)
                    {
                        float2 neighbour = float2(x, y);
                        float2 seed = float2(Hash(cell + neighbour + salt), Hash(cell + neighbour + salt + 57));
                        float2 centre = 0.5 + 0.4 * sin(seed * 6.2831853 + seconds * (0.6 + seed.yx * 0.6));
                        float d = length(neighbour + centre - local);
                        second = d < nearest ? nearest : min(second, d);
                        nearest = min(nearest, d);
                    }
                return (second - nearest) * size;
            }

            // Refract the light net through a moving ripple so its filaments bow between junctions.
            float Caustics(float2 p, float seconds, float depth)
            {
                float fade = smoothstep(_Caustics.x, _Caustics.x + 3, depth) * (1 - smoothstep(_Caustics.y * 0.3, _Caustics.y, depth));
                if (fade <= 0) return 0;
                float t = seconds * _Caustics.w;
                float2 ripple = sin(p.yx / (_Caustics.z * 0.57) + float2(0.63, -0.47) * t);
                float gap = NetGap(p + ripple * (_Caustics.z * 0.18) + float2(1.1, 0.5) * t, t, _Caustics.z, 0);
                float light = 1 - smoothstep(0.35, 1.55, gap);
                return light * fade * lerp(0.04, 0.72, smoothstep(0.3, 0.74, Noise(p / 16 + t * 0.09)));
            }

            // Invert the retreat curve to find when this wave last uncovered this specific texel.
            float Wetness(float at, float reach, float runUp, float cycle)
            {
                float retreat = (at / reach - (1 - runUp)) / runUp;
                if (retreat < 0) return 0;
                float uncovered = 0.6 + 0.4 * (0.5 - sin(asin(1 - 2 * saturate(retreat)) / 3));
                if (cycle < uncovered) return 0;
                return 1 - smoothstep(0, 1, cycle - uncovered);
            }

            // The waves along the coast. A wave forms a few pixels out as a lighter line, breaks into foam in the
            // shallows, runs up to the land and draws back, uncovering wet sand and leaving lacy foam that thins out
            // until the next one arrives. Each stretch of coast takes its waves at its own time.
            void Shore(float2 p, float distance, float seconds, inout half3 color, inout half alpha)
            {
                float storm = _WaterSeaState;
                float reach = _ShoreWash.x * (0.5 + Noise(p / 40 + 2.9)) * (1 + storm * 0.6);
                float formAt = _ShoreWash.z * (1 + storm * 0.4);
                if (distance > formAt + 3) return;
                float wave = seconds / _ShoreWash.y + Noise(p / 64) * 0.7 + Noise(p / 19) * 0.08;
                float cycle = frac(wave), count = floor(wave);
                float at = distance + (Noise(p / float2(5, 3) + 11.3) - 0.5) * 2;

                // The water's edge: out at the reach while a wave comes in, rushing up the sand as it arrives and drawing
                // back after. How far each wave runs up varies along the coast.
                float runUp = 0.65 + 0.35 * Noise(p / 30 + count * 7.3);
                float edge = cycle < 0.5 ? reach
                    : cycle < 0.6 ? reach * (1 - runUp * smoothstep(0.5, 0.6, cycle))
                    : reach * (1 - runUp * (1 - smoothstep(0.6, 1, cycle)));
                float fromEdge = at - edge;
                if (fromEdge < 0)
                {
                    float previousRunUp = 0.65 + 0.35 * Noise(p / 30 + (count - 1) * 7.3);
                    float wet = max(Wetness(at, reach, runUp, cycle), Wetness(at, reach, previousRunUp, cycle + 1));
                    color = _WetSandColor.rgb;
                    alpha = _WetSandColor.a * wet;
                }

                float foam = 0;
                if (cycle < 0.5)
                {
                    if (fromEdge < 0) return;
                    // An incoming wave: a lighter line moving in, breaking into foam over the last pixels.
                    float crest = lerp(formAt, reach, cycle / 0.5);
                    bool breaking = crest < reach + 6;
                    float offCrest = abs(distance + (Noise(p / float2(7, 4) + 3.1) - 0.5) * 3 - crest);
                    if (offCrest < (breaking ? 1.25 : 0.6) && Noise(p / 9 + count * 5.1) > (breaking ? 0.25 : 0.4))
                        foam = breaking ? 1 : 0.3;
                    if (at < edge + 1 && Noise(p / 3 + 7.7) > 0.45) foam = max(foam, 0.6);
                }
                else
                {
                    // Let foam thin over newly exposed sand as the edge passes, then fade the wash before the next wave.
                    float fade = 1 - smoothstep(0, clamp(_ShoreWash.w, 0.01, 1), (cycle - 0.6) / 0.4);
                    float exposedFade = smoothstep(-2, 0, fromEdge);
                    float lace = NetGap(p + count * 23.1, count, 5, 211);
                    float patch = Noise(p / 6 + count * 9.7);
                    float rim = 1 - smoothstep(0.6, 1.2, fromEdge);
                    float trail = at < reach + 3 && lace < 1.2 ? 0.85 * smoothstep(0.3, 0.5, patch) : 0;
                    float runUpFoam = (1 - smoothstep(1.2, 3, fromEdge)) * (1 - smoothstep(0.57, 0.6, cycle));
                    runUpFoam *= smoothstep(0.35, 0.55, patch);
                    foam = max(rim, max(trail, runUpFoam)) * exposedFade * fade;
                }
                color = lerp(color, _FoamColor.rgb, foam);
                alpha = max(alpha, foam);
            }

            float Ring(float2 offset, float2 radius)
            {
                float d = length(offset / radius);
                return 1 - smoothstep(0.35, 1, abs(d - 1) * min(radius.x, radius.y));
            }

            // Gameplay ripples (WaterInteraction.SpawnRipple), foam around water contacts and rain splashes, in world pixels.
            float Interactions(float2 p, float seconds)
            {
                float foam = 0;
                if (_Interaction.x > 0)
                    for (uint i = 0; i < 16; i++)
                    {
                        float4 ripple = _WaterRipples[i];
                        float age = _WaterInteractionClock - ripple.z;
                        float radius = 1 + floor(age * _AnimationFps);
                        if (ripple.w <= 0 || age < 0 || radius > ripple.w) continue;
                        float2 offset = p - floor(ripple.xy * _PixelsPerUnit) - 0.5;
                        foam = max(foam, Ring(offset, float2(radius, max(1, radius * 0.5))) * (1 - radius / (ripple.w + 1)));
                    }
                if (_Interaction.z > 0)
                    for (uint j = 0; j < uint(_WaterContactCount); j++)
                    {
                        float4 contact = _WaterContacts[j];
                        float2 offset = p - floor(contact.xy * _PixelsPerUnit) - 0.5;
                        foam = max(foam, Ring(offset, contact.zw + 0.5) * 0.6);
                    }
                if (_Interaction.y > 0 && _WaterRain > 0)
                {
                    float2 cell = floor(p / 8), local = p - cell * 8;
                    float clock = seconds * 2 + Hash(cell);
                    float seed = Hash(cell + floor(clock) * 17);
                    float2 center = 2 + float2(seed, Hash(cell + floor(clock) * 31)) * 4;
                    float age = frac(clock);
                    float drop = Ring(local - center, float2(1 + age * 2, 0.75 + age));
                    foam = max(foam, drop * (1 - age) * step(seed, _WaterRain) * 0.55);
                }
                return floor(saturate(foam) * 4 + 0.5) / 4;
            }

            half4 Fragment(Varyings input) : SV_Target
            {
                int2 g = int2(floor((input.positionWS.xy - _WorldOrigin.xy) * _PixelsPerUnit));
                float2 p = g + 0.5;
                float seconds = floor(_Time.y * _AnimationFps) / _AnimationFps;
                float distance = ShoreDistance(g) + _TideOffset;
                float depth = SeaDepth(p, distance);
                half4 water = WaterAtDepth(depth);
                half3 color = water.rgb;
                half alpha = water.a;

                // Sunlight on the shallow sand.
                if (depth < _Caustics.y)
                {
                    // Composite the lit filament over the transparent tint. A clear sandbar can
                    // catch bright light even where the surrounding water adds very little color.
                    float light = Caustics(p, seconds, depth) * _CausticColor.a;
                    half coverage = alpha + (1 - alpha) * light;
                    if (coverage > 0) color = lerp(color * alpha, _CausticColor.rgb, light) / coverage;
                    alpha = coverage;
                }

                Surface(p, seconds, depth, color);

                Shore(p, distance, seconds, color, alpha);

                float foam = Interactions(floor(input.positionWS.xy * _PixelsPerUnit) + 0.5, seconds);
                color = lerp(color, _FoamColor.rgb, foam);
                alpha = max(alpha, foam);
                // Shadows are tested from beach height: the shadow test reads whole tile levels, and a beach tile the
                // rounded shore leaves water in would otherwise shade that water; taller land still casts shadows on it.
                if (PixelInShadowAt(input.positionWS - float3(0, 0, 1.0 / 16))) color *= _PixelShadowTint.rgb;
                return half4(color, alpha);
            }
            ENDHLSL
        }
    }
}
