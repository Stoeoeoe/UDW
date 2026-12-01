// The sea of a world: a flat surface drawn over the seabed with the 2D ocean's look (UrdewValley/Pixel Ocean): stepped
// depth colours, caustics, broken swells and a coastal wash running towards land, plus the 2D water's surface highlights
// as glints on open water, all on the logical pixel grid. Weather's sea state and rain, gameplay ripples and water
// contacts' foam come from WaterInteraction's globals, as on the 2D ocean. Its
// settings come from a WaterProfile (WaterProfile.Apply), its distances to land from _ShoreDistances, one texel per
// world texel measured in logical pixels. Texels inside a cast shadow take the shadow tint. Ground the surface lies
// below hides it through the depth test; near the shore the surface fades over the beach slope to show the seabed.
Shader "World/Ocean"
{
    Properties
    {
        [HideInInspector] _ShoreDistances ("Shore distances", 2D) = "white" {}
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
            half4 _BaseColor, _DeepColor, _WaveColor, _HighlightColor;
            float _PixelsPerUnit, _AnimationFps, _CausticIntensity, _CausticScale;
            float4 _OceanSurface; // Beach slope width, wobble pixels, wobble period.
            float4 _Depth, _DepthShape, _Swell, _SwellShape, _Surf, _SwellLook, _ShorelineEffects, _Foam;
            float4 _SurfaceHighlights;     // Enabled, visible share of each cycle, density, speed.
            float4 _SurfaceHighlightShape; // Scale, stretch x, stretch y.
            float _ShoreRange;    // Distances are capped at this many pixels: open water.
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

            float ShoreSample(int2 texel)
            {
                uint width, height;
                _ShoreDistances.GetDimensions(width, height);
                if (texel.x < 0 || texel.y < 0 || texel.x >= (int)width || texel.y >= (int)height) return _ShoreRange;
                return LOAD_TEXTURE2D(_ShoreDistances, texel).r;
            }

            // Interpolates the per-pixel distances, so a moving foam front steps by half pixels rather than jumping.
            float ShoreDistance(float2 positionWS)
            {
                float2 p = (positionWS - _WorldOrigin.xy) * _PixelsPerUnit - 0.5;
                int2 cell = int2(floor(p));
                float2 f = frac(p);
                return lerp(lerp(ShoreSample(cell), ShoreSample(cell + int2(1,0)), f.x),
                    lerp(ShoreSample(cell + int2(0,1)), ShoreSample(cell + 1), f.x), f.y);
            }

            float Steps(float value, float levels) { return floor(saturate(value) * levels + 0.5) / levels; }

            float2 SurfaceWobble(float2 p, float seconds)
            {
                float phase = seconds * 6.2831853 / _OceanSurface.z;
                return float2(sin(p.y * 0.065 + phase), cos(p.x * 0.05 - phase)) * _OceanSurface.y;
            }

            float Caustics(float2 p, float seconds)
            {
                float2 q = (p + SurfaceWobble(p, seconds)) * (_CausticScale / 16);
                q += sin(q.yx * 1.7 + seconds * 0.3) * 0.22;
                float2 cell = floor(q), local = frac(q);
                float nearest = 10, second = 10;
                [unroll] for (int y = -1; y <= 1; y++)
                    [unroll] for (int x = -1; x <= 1; x++)
                    {
                        float2 neighbour = float2(x,y);
                        float2 seed = float2(Hash(cell + neighbour), Hash(cell + neighbour + 37));
                        float2 cellCenter = 0.5 + 0.3 * sin(seed * 6.2831853 + seconds * 0.65);
                        float2 delta = neighbour + cellCenter - local;
                        float d = dot(delta, delta);
                        second = min(second, max(nearest, d));
                        nearest = min(nearest, d);
                    }
                return Steps(1 - smoothstep(0.025, 0.16, second - nearest), 3);
            }

            half3 Ocean(float2 pixel, float distance, float seconds)
            {
                float2 p = floor(pixel) + 0.5;
                float2 fine = (floor(pixel * 2) + 0.5) * 0.5;
                float storm = _WaterSeaState;
                float depth = distance + (Noise(p / _DepthShape.z) - 0.5) * _DepthShape.y * 2;
                float deep = _Depth.z > 0 ? saturate((depth - _Depth.y) / _Depth.z) : step(_Depth.y, depth);
                half3 color = lerp(_BaseColor.rgb, _DeepColor.rgb, _Depth.x * Steps(deep, 5));

                if (_CausticIntensity > 0)
                {
                    float start = max(_OceanSurface.x, _Depth.x > 0 ? _Depth.y : 0);
                    float end = _Depth.x > 0 ? max(start, _Depth.y + _Depth.z) : _ShoreRange;
                    float offshore = end > start ? smoothstep(start, end, distance) : step(start, distance);
                    color = lerp(color, _HighlightColor.rgb, Caustics(p, seconds) * offshore * _CausticIntensity);
                }

                if (_Swell.x > 0)
                {
                    float2 wobble = SurfaceWobble(p, seconds);
                    p += wobble;
                    fine += wobble;
                    float2 travel = _SwellShape.xy;
                    float2 across = float2(travel.y, -travel.x);
                    float along = dot(p, across), forward = dot(p, travel);
                    float drift = seconds * _Swell.z;
                    float bend = (Noise(float2(along / 40, (forward - drift * 0.3) / 72)) - 0.5) * _Surf.w * 14;
                    float phase = (forward + bend - drift) / _Swell.y;
                    float roll = cos(phase * 6.2831853);
                    float offshore = smoothstep(2, _Surf.x, distance);
                    float body = Steps(saturate(roll * 0.5 + 0.5), 4);
                    color = lerp(color, _WaveColor.rgb, body * _SwellLook.y * offshore * (0.55 + storm * 0.25));

                    float stretch = Noise(float2(along / _SwellLook.z, floor(phase + 0.5) * 2.71));
                    float coverage = smoothstep(_SwellShape.z * 0.72, _SwellShape.z * 0.72 + 0.22, stretch);
                    float finePhase = (dot(fine, travel) + bend - drift) / _Swell.y;
                    float crestDistance = abs(frac(finePhase + 0.5) - 0.5) * _Swell.y;
                    float width = (_Swell.w + storm * 0.5) * coverage;
                    float crest = (1 - smoothstep(width * 0.3, width + 0.5, crestDistance)) * coverage * offshore;
                    color = lerp(color, _WaveColor.rgb, Steps(crest, 3) * 0.65);
                    float whitecap = smoothstep(0.72, 0.9, stretch) * crest * storm;
                    color = lerp(color, _HighlightColor.rgb, Steps(whitecap, 3) * 0.65);
                }

                return color;
            }

            uint Pcg(uint v)
            {
                uint state = v * 747796405u + 2891336453u;
                uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
                return (word >> 22u) ^ word;
            }

            float Rand(uint2 cell, uint salt)
            {
                uint h = Pcg(Pcg(cell.x ^ (salt * 0x9E3779B9u)) + cell.y);
                return float(h) * (1.0 / 4294967296.0);
            }

            float LifeEnvelope(float life) { return smoothstep(0.0, 0.25, life) * (1.0 - smoothstep(0.75, 1.0, life)); }

            // Glints, as the 2D water's surface highlights: one-pixel streaks that grow, hold and shrink about a stable
            // centre, drifting slowly east, in the Wave colour with Foam at their peak. Each cell of the stretched grid
            // holds at most one. g is the pixel from the maps' south-west corner.
            half3 Glints(uint2 g, float seconds, half3 color)
            {
                if (!(_SurfaceHighlights.x > 0 && _SurfaceHighlights.y > 0 && _SurfaceHighlights.z > 0)) return color;
                uint2 size = uint2(max(int2(round(_SurfaceHighlightShape.yz / _SurfaceHighlightShape.x * _PixelsPerUnit)), int2(8, 3)));
                uint2 p = g - uint2(int2(round(_SurfaceHighlights.w * seconds * _PixelsPerUnit), 0));
                uint2 cell = p / size;
                uint2 local = p % size;
                if (Rand(cell, 7u) >= _SurfaceHighlights.z) return color;
                float cycle = frac(seconds * _SurfaceHighlights.w * 0.5 + Rand(cell, 8u));
                if (cycle >= _SurfaceHighlights.y) return color;
                float life = cycle / _SurfaceHighlights.y;
                uint fullLength = size.x / 4u + uint(Rand(cell, 9u) * (size.x / 2u));
                uint shown = uint(round(fullLength * LifeEnvelope(life)));
                if (shown == 0u) return color;
                uint fullStart = uint(Rand(cell, 10u) * (size.x - fullLength));
                uint start = fullStart + (fullLength - shown) / 2u;
                uint row = 1u + uint(Rand(cell, 11u) * (size.y - 2u));
                if (local.x < start || local.x >= start + shown) return color;
                uint x = local.x - fullStart;
                if (local.y == row + (x * 2u >= fullLength ? 1u : 0u))
                    return life >= 0.30 && life <= 0.70 ? _HighlightColor.rgb : _WaveColor.rgb;
                return color;
            }

            half3 CoastalWash(float2 pixel, float distance, float seconds, half3 color, out float coverage)
            {
                coverage = 0;
                float2 p = floor(pixel) + 0.5;
                float2 fine = (floor(pixel * 2) + 0.5) * 0.5;
                if (_ShorelineEffects.x > 0 && _ShorelineEffects.y > 0 && _Surf.y > 0)
                {
                    float zone = _Surf.y * (1 + _WaterSeaState);
                    float coastOffset = Noise(p / 48) * 0.24;
                    float cycle = frac(seconds * _Foam.z + coastOffset);
                    float front = zone * (1 - cycle);
                    float ragged = (Noise(fine / float2(5,3)) - 0.5) * 1.5;
                    float behind = distance + ragged - front;
                    float arrival = smoothstep(0, 0.18, cycle);
                    float retreat = 1 - smoothstep(0.86, 1, cycle);
                    float envelope = arrival * retreat;
                    float edge = 1 - smoothstep(0.35, 1.1, abs(behind));
                    float wash = step(0, behind) * (1 - smoothstep(0, max(_Surf.z, 0.5), behind));
                    float lace = Noise(fine / float2(2.5,1.5) + float2(cycle * 0.8, 0));
                    wash *= smoothstep(0.3, 0.65, lace) * 0.6;
                    float shoreFade = 1 - smoothstep(zone * 0.75, zone + 1, distance);
                    float stretches = smoothstep(0.25, 0.55, Noise(p / 9 + float2(cycle * 0.2, 0)));
                    float foam = max(edge * stretches, wash) * envelope * shoreFade * saturate(_Foam.y * 2);
                    coverage = Steps(foam, 4);
                    color = lerp(color, _HighlightColor.rgb, coverage);
                    float rim = (1 - smoothstep(0.75, _Foam.x + 0.75, distance)) *
                        smoothstep(0.5, 0.75, Noise(p / 4 + cycle * 0.3)) * 0.25;
                    float rimCoverage = Steps(rim * _Foam.y, 4);
                    color = lerp(color, _HighlightColor.rgb, rimCoverage);
                    coverage = max(coverage, rimCoverage);
                }
                return color;
            }

            float Ring(float2 offset, float2 radius)
            {
                float d = length(offset / radius);
                return 1 - smoothstep(0.35, 1, abs(d - 1) * min(radius.x, radius.y));
            }

            // As the 2D ocean: gameplay ripples (WaterInteraction.SpawnRipple), foam around water contacts and rain
            // splashes, all in world pixels.
            half3 Interactions(float2 p, float seconds, half3 color)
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
                return lerp(color, _HighlightColor.rgb, Steps(foam, 4));
            }

            half4 Fragment(Varyings input) : SV_Target
            {
                float2 pixel = input.positionWS.xy * _PixelsPerUnit;
                float2 fine = (floor(pixel * 2) + 0.5) / (2 * _PixelsPerUnit);
                float distance = ShoreDistance(fine);
                float seconds = floor(_Time.y * _AnimationFps) / _AnimationFps;
                half3 color = Ocean(pixel, distance, seconds);
                // Glints keep to open water, clear of the surf.
                if (distance > _Surf.y * 2)
                    color = Glints(uint2(floor((input.positionWS.xy - _WorldOrigin.xy) * _PixelsPerUnit)), seconds, color);
                float foamCoverage;
                color = CoastalWash(pixel, distance, seconds, color, foamCoverage);
                color = Interactions(floor(pixel) + 0.5, seconds, color);
                // The first water texel is one pixel from land. Fade from that edge over the beach slope.
                float opacity = _OceanSurface.x > 0 ? smoothstep(0, _OceanSurface.x, max(0, distance - 0.5)) : 1;
                opacity = max(opacity, foamCoverage);
                if (PixelInShadowAt(input.positionWS)) color *= _PixelShadowTint.rgb;
                return half4(color, opacity);
            }
            ENDHLSL
        }
    }
}
