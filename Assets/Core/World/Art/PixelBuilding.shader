// Draws a building baked by Vulcanus: its mesh's texture coordinates point at the baked image, which holds the colours
// and lines as the game camera sees them, and at the normal image. Keep in sync with Vulcanus gameLit.
Shader "World/Building"
{
    Properties
    {
        [NoScaleOffset] _MainTex ("Colour", 2D) = "white" {}
        [NoScaleOffset] _NormalTex ("Normals (east, north, up)", 2D) = "gray" {}
        _ShadowLift ("Levels above the surface its shadows are looked for", Float) = 0
        _LowestLevel ("Level below which nothing is drawn (rock under the sea has its own shader)", Float) = -1000
    }

    SubShader
    {
        Tags { "RenderType" = "TransparentCutout" "RenderPipeline" = "UniversalPipeline" "Queue" = "AlphaTest" }
        Cull Off

        Pass
        {
            Name "PixelBuilding"
            Tags { "LightMode" = "UniversalForward" }

            HLSLPROGRAM
            #pragma vertex Vertex
            #pragma fragment Fragment
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            #include "World.hlsl"

            TEXTURE2D(_MainTex);
            TEXTURE2D(_NormalTex);

            CBUFFER_START(UnityPerMaterial)
                float _ShadowLift, _LowestLevel;
            CBUFFER_END

            struct Attributes
            {
                float4 positionOS : POSITION;
                float2 uv : TEXCOORD0;
            };

            struct Varyings
            {
                float4 positionCS : SV_POSITION;
                float2 uv : TEXCOORD0;
                float3 positionWS : TEXCOORD1;
            };

            Varyings Vertex(Attributes input)
            {
                Varyings output;
                output.positionWS = TransformObjectToWorld(input.positionOS.xyz);
                output.positionCS = TransformWorldToHClip(output.positionWS);
                output.uv = input.uv;
                return output;
            }

            float BuildingRay(float3 start, float2 reach)
            {
                float span = max(abs(reach.x), abs(reach.y));
                if (span == 0) return 0;
                return PixelInShadowAt(start, reach, 1 / (16 * span)) ? 1 : 0;
            }

            half4 Fragment(Varyings input) : SV_Target
            {
                half4 color = PixelLoad(_MainTex, input.uv);
                clip(min(color.a - 0.5, -input.positionWS.z - _LowestLevel));
                // East, north and up; the world's height runs along -z.
                float3 baked = PixelLoad(_NormalTex, input.uv).rgb * 2 - 1;
                float3 normalWS = normalize(float3(baked.x, baked.y, -baked.z));
                float facing = dot(normalWS, _PixelSunDirection.xyz);
                // Measure sideways turns separately so shallow gables still read as two planes.
                float turn = normalWS.x * _PixelSunDirection.x + max(0, normalWS.z) * _PixelSunDirection.z;
                float highlight = turn > 0.3 ? 0.52 : turn > 0.075 ? 0.26 : 0;
                float shade = turn < -0.3 ? 2.2 : turn < -0.075 ? 1.15 : facing < 0 ? 1 : 0;
                float coverage = 0;
                bool front = !PixelFacesShadowLight(normalWS);
                if (_PixelShadowMarch.w > 0 && (!front || facing > 0))
                {
                    // The ground light would trace through the front wall. Trace out towards
                    // the face light there so a projecting tower can still shade the facade.
                    // A shorter cast keeps the edge of a tower's shadow visible on the lower roof.
                    float2 reach = front ? _PixelSunDirection.xy / _PixelSunDirection.z : _PixelShadowMarch.xy * 0.4;
                    float3 start = input.positionWS + normalWS * 0.125 - float3(0, 0, _ShadowLift);
                    float2 spread = float2(reach.x - reach.y, reach.x + reach.y) * 0.1;
                    coverage = (2 * BuildingRay(start, reach) + BuildingRay(start, reach - spread)
                        + BuildingRay(start, reach + spread)) * 0.25;
                }
                float3 sun = 1 + highlight * (1 - coverage) * float3(1, 0.9, 0.65);
                float3 loss = coverage * (1 - _PixelShadowTint.rgb);
                float roof = saturate(-normalWS.z);
                float3 roofCast = 1 - roof * roof * loss;
                float3 cast = (1 - loss) * roofCast * roofCast;
                float3 side = shade > 0 ? pow(_PixelAwayTint.rgb, shade) : 1;
                color.rgb *= sun * side * cast;
                return half4(PixelDaylit(color.rgb, input.positionWS), 1);
            }
            ENDHLSL
        }
    }
}
